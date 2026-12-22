/**
 * M6.2 round 1 soft bloom (ADR 0041 addendum): a dual-filter bloom (prefilter + downsample to a
 * quarter, then 1/8, 1/16, 1/32, tent upsamples added back up) that never writes a full-resolution
 * target. The grade pass samples the quarter-resolution result and adds it before tone mapping,
 * so the bloom costs one full-resolution READ instead of three's UnrealBloomPass with its
 * full-resolution additive copy (measured ~10 fps at 1080p on the vista view).
 *
 * Threshold and strength keep the meaning of `atmosphere.yaml` `post.bloom` (linear HDR luminance
 * before tone mapping); `radius` weighs the wider levels in the upsample.
 */
import {
  AddEquation,
  CustomBlending,
  HalfFloatType,
  LinearFilter,
  OneFactor,
  ShaderMaterial,
  Vector2,
  WebGLRenderTarget,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';

/** Bloom levels below the quarter-resolution one. */
const LEVELS = 4;
/** First level divisor (quarter resolution). */
const FIRST_DIVISOR = 4;

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4( position.xy, 0.0, 1.0 );
}
`;

/** 4 bilinear taps around the centre (a 4 × 4 texel box at the source) with a soft threshold. */
const PREFILTER = /* glsl */ `
uniform sampler2D tSource;
uniform vec2 uTexel;
uniform float uThreshold;
varying vec2 vUv;
vec3 tap( vec2 uv ) {
  vec3 c = texture2D( tSource, uv ).rgb;
  float l = max( c.r, max( c.g, c.b ) );
  // Soft knee: everything above the threshold, a gentle ramp below it, fireflies clamped.
  float knee = uThreshold * 0.5;
  float soft = clamp( l - uThreshold + knee, 0.0, 2.0 * knee );
  soft = soft * soft / ( 4.0 * knee + 1e-4 );
  float w = max( soft, l - uThreshold ) / max( l, 1e-4 );
  return min( c * w, vec3( 64.0 ) );
}
void main() {
  vec2 o = uTexel * 1.0;
  vec3 c = tap( vUv + vec2( -o.x, -o.y ) ) + tap( vUv + vec2( o.x, -o.y ) )
    + tap( vUv + vec2( -o.x, o.y ) ) + tap( vUv + vec2( o.x, o.y ) );
  gl_FragColor = vec4( c * 0.25, 1.0 );
}
`;

/** Dual-filter downsample (5 taps). */
const DOWN = /* glsl */ `
uniform sampler2D tSource;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  vec2 o = uTexel;
  vec3 c = texture2D( tSource, vUv ).rgb * 4.0;
  c += texture2D( tSource, vUv + vec2( -o.x, -o.y ) ).rgb;
  c += texture2D( tSource, vUv + vec2( o.x, -o.y ) ).rgb;
  c += texture2D( tSource, vUv + vec2( -o.x, o.y ) ).rgb;
  c += texture2D( tSource, vUv + vec2( o.x, o.y ) ).rgb;
  gl_FragColor = vec4( c / 8.0, 1.0 );
}
`;

/** Dual-filter tent upsample (8 taps), added onto the next larger level. */
const UP = /* glsl */ `
uniform sampler2D tSource;
uniform vec2 uTexel;
uniform float uWeight;
varying vec2 vUv;
void main() {
  vec2 o = uTexel;
  vec3 c = texture2D( tSource, vUv + vec2( -2.0 * o.x, 0.0 ) ).rgb;
  c += texture2D( tSource, vUv + vec2( 2.0 * o.x, 0.0 ) ).rgb;
  c += texture2D( tSource, vUv + vec2( 0.0, -2.0 * o.y ) ).rgb;
  c += texture2D( tSource, vUv + vec2( 0.0, 2.0 * o.y ) ).rgb;
  c += texture2D( tSource, vUv + vec2( -o.x, -o.y ) ).rgb * 2.0;
  c += texture2D( tSource, vUv + vec2( o.x, -o.y ) ).rgb * 2.0;
  c += texture2D( tSource, vUv + vec2( -o.x, o.y ) ).rgb * 2.0;
  c += texture2D( tSource, vUv + vec2( o.x, o.y ) ).rgb * 2.0;
  gl_FragColor = vec4( c / 12.0 * uWeight, 1.0 );
}
`;

const material = (fragmentShader: string, additive: boolean): ShaderMaterial => {
  const m = new ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader,
    uniforms: {
      tSource: { value: null },
      uTexel: { value: new Vector2() },
      uThreshold: { value: 2 },
      uWeight: { value: 1 },
    },
    depthTest: false,
    depthWrite: false,
  });
  if (additive) {
    m.blending = CustomBlending;
    m.blendEquation = AddEquation;
    m.blendSrc = OneFactor;
    m.blendDst = OneFactor;
  }
  return m;
};

/** Level divisor of bloom level `i` (0 = quarter resolution). Pure. */
export function bloomLevelSize(width: number, height: number, i: number): [number, number] {
  const divisor = FIRST_DIVISOR * 2 ** i;
  return [Math.max(1, Math.round(width / divisor)), Math.max(1, Math.round(height / divisor))];
}

/**
 * The bloom pass: reads the scene (readBuffer) and leaves it untouched (`needsSwap = false`); the
 * result is `texture` (quarter resolution, linear HDR) for the grade pass.
 */
export class SoftBloomPass extends Pass {
  threshold = 2;
  strength = 0.5;
  radius = 0.4;
  private readonly targets: WebGLRenderTarget[] = [];
  private readonly prefilter = material(PREFILTER, false);
  private readonly down = material(DOWN, false);
  private readonly up = material(UP, true);
  private readonly quad = new FullScreenQuad();

  constructor() {
    super();
    this.needsSwap = false;
    for (let i = 0; i < LEVELS; i++) {
      this.targets.push(
        new WebGLRenderTarget(1, 1, {
          type: HalfFloatType,
          depthBuffer: false,
          minFilter: LinearFilter,
          magFilter: LinearFilter,
        }),
      );
    }
  }

  /** The bloom result (quarter resolution). */
  get texture(): Texture {
    return (this.targets[0] as WebGLRenderTarget).texture;
  }

  override setSize(width: number, height: number): void {
    this.targets.forEach((target, i) => {
      const [w, h] = bloomLevelSize(width, height, i);
      target.setSize(w, h);
    });
  }

  private draw(
    renderer: WebGLRenderer,
    mat: ShaderMaterial,
    source: Texture,
    texelW: number,
    texelH: number,
    target: WebGLRenderTarget,
  ): void {
    mat.uniforms.tSource!.value = source;
    (mat.uniforms.uTexel!.value as Vector2).set(1 / texelW, 1 / texelH);
    this.quad.material = mat;
    renderer.setRenderTarget(target);
    this.quad.render(renderer);
  }

  override render(
    renderer: WebGLRenderer,
    _writeBuffer: WebGLRenderTarget,
    readBuffer: WebGLRenderTarget,
  ): void {
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    const first = this.targets[0] as WebGLRenderTarget;
    this.prefilter.uniforms.uThreshold!.value = this.threshold;
    this.draw(
      renderer,
      this.prefilter,
      readBuffer.texture,
      readBuffer.width,
      readBuffer.height,
      first,
    );
    for (let i = 1; i < LEVELS; i++) {
      const src = this.targets[i - 1] as WebGLRenderTarget;
      this.draw(renderer, this.down, src.texture, src.width, src.height, this.targets[i]!);
    }
    // Upsample: add each smaller level onto the next larger one (radius weighs the wide glow).
    this.up.uniforms.uWeight!.value = 0.6 + this.radius;
    for (let i = LEVELS - 1; i > 0; i--) {
      const src = this.targets[i] as WebGLRenderTarget;
      this.draw(renderer, this.up, src.texture, src.width, src.height, this.targets[i - 1]!);
    }
    renderer.autoClear = autoClear;
  }

  override dispose(): void {
    for (const target of this.targets) target.dispose();
    this.prefilter.dispose();
    this.down.dispose();
    this.up.dispose();
    this.quad.dispose();
  }
}
