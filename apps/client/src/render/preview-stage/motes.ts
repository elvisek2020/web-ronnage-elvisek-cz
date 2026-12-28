/**
 * A few motes of light that rise from the painted circle when another class steps on it, in its colour (lobby.css flares the runes for
 * the same time). One draw call, and none at all in between.
 */
import {
  AddEquation,
  BufferGeometry,
  Color,
  CustomBlending,
  Float32BufferAttribute,
  OneFactor,
  Points,
  ShaderMaterial,
  ZeroFactor,
} from 'three';

const COUNT = 26;
/** From the flare to the last mote (s). */
export const FLARE_S = 2.6;

const VERTEX = `
attribute vec4 aSeed;
uniform float uAge;
uniform float uScale;
varying float vLight;
void main() {
  float age = clamp((uAge - 0.5 * aSeed.z) / (1.3 + 0.8 * aSeed.y), 0.0, 1.0);
  float a = 6.2832 * aSeed.x + 0.5 * age * (aSeed.w - 0.5);
  float r = 0.98 + 0.14 * aSeed.w - 0.2 * age;
  // The painted circle is seen steeper than the camera of the figure looks: deeper than round.
  vec3 at = vec3(r * cos(a), 0.02 + (0.5 + 0.7 * aSeed.y) * age * (1.6 - 0.6 * age), 1.2 * r * sin(a));
  vLight = smoothstep(0.0, 0.12, age) * (1.0 - age) * (1.0 - age) * (0.5 + 0.5 * aSeed.z);
  vec4 seen = modelViewMatrix * vec4(at, 1.0);
  gl_PointSize = min((0.05 + 0.05 * aSeed.w) * uScale / -seen.z, 60.0);
  gl_Position = vLight > 0.003 ? projectionMatrix * seen : vec4(2.0, 2.0, 2.0, 1.0);
}`;

const FRAGMENT = `
uniform vec3 uColor;
varying float vLight;
void main() {
  float r = 2.0 * length(gl_PointCoord - 0.5);
  if (r > 1.0) discard;
  gl_FragColor = vec4(uColor * vLight * (1.3 * exp(-r * r * 26.0) + 0.35 * pow(1.0 - r, 2.6)), 0.0);
}`;

/** The colour of a class as light: as bright as any other, whatever paint it is. Red paint makes pink light, so warm goes towards fire. */
export function lightOf(color: string): Color {
  const hsl = { h: 0, s: 0, l: 0 };
  new Color(color).getHSL(hsl);
  const hue = hsl.h < 0.1 ? hsl.h + 0.022 : hsl.h;
  return new Color().setHSL(hue, Math.min(1, hsl.s * 1.35 + 0.25), 0.54);
}

/** Numbers in [0, 1), the same on every visit. */
function seeds(count: number): number[] {
  let state = 7;
  return Array.from({ length: count }, () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  });
}

export class RuneMotes {
  readonly points: Points<BufferGeometry, ShaderMaterial>;
  private ageS = FLARE_S;

  constructor() {
    const geometry = new BufferGeometry();
    const none = new Float32Array(COUNT * 3);
    geometry.setAttribute('position', new Float32BufferAttribute(none, 3));
    geometry.setAttribute('aSeed', new Float32BufferAttribute(seeds(COUNT * 4), 4));
    const material = new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: { uAge: { value: 0 }, uScale: { value: 1 }, uColor: { value: new Color() } },
      // Light over the painted page, not paint: the canvas stays as see-through as it was.
      transparent: true,
      depthWrite: false,
      blending: CustomBlending,
      blendEquation: AddEquation,
      blendSrc: OneFactor,
      blendDst: OneFactor,
      blendSrcAlpha: ZeroFactor,
      blendDstAlpha: OneFactor,
    });
    this.points = new Points(geometry, material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    this.points.visible = false;
  }

  get rising(): boolean {
    return this.ageS < FLARE_S;
  }

  flare(color: string): void {
    this.points.material.uniforms.uColor!.value = lightOf(color);
    this.ageS = 0;
  }

  /** `scale` = pixels a metre has one metre away from the camera. */
  step(dtS: number, scale: number): void {
    this.ageS = Math.min(this.ageS + dtS, FLARE_S);
    this.points.visible = this.rising;
    const { uniforms } = this.points.material;
    uniforms.uAge!.value = this.ageS;
    uniforms.uScale!.value = scale;
  }

  dispose(): void {
    this.points.geometry.dispose();
    this.points.material.dispose();
  }
}
