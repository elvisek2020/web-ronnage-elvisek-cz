/**
 * M6.2 post-processing (docs/milestones/M6.2.md §11.7, ADR 0041), three r187
 * `three/examples/jsm/postprocessing/*` only:
 *
 * | mode   | chain                                                                         |
 * | ------ | ----------------------------------------------------------------------------- |
 * | `none` | no composer: `renderer.render` straight to the screen (as before M6.2)        |
 * | `fxaa` | RenderPass → GradeOutput (tone map + sRGB + LUT + vignette) → FXAA (screen)    |
 * | `full` | RenderPass → SoftBloom (quarter res, no swap) → GradeOutput → FXAA (screen)   |
 *
 * Round 1: `full` used three's UnrealBloom (half res, full-resolution additive copy) and SMAA
 * (three passes): ~15 fps at 1080p. The soft bloom (`soft-bloom.ts`) is added inside the grade
 * pass and FXAA runs after the grade.
 * Order notes (deviation from the spec table, same passes): AA must see the final image space it
 * was made for. FXAA runs after the output transform, and
 * the colour grade lives in the same full-screen pass as the tone mapping and the sRGB transfer
 * (one pass less than a separate grade ShaderPass; identical result).
 */
import {
  ACESFilmicToneMapping,
  AgXToneMapping,
  ClampToEdgeWrapping,
  ColorManagement,
  Data3DTexture,
  GLSL3,
  LinearFilter,
  NeutralToneMapping,
  RawShaderMaterial,
  RGBAFormat,
  SRGBTransfer,
  UnsignedByteType,
  Vector2,
  type Camera,
  type IUniform,
  type Scene,
  type ToneMapping,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { FXAAPass } from 'three/addons/postprocessing/FXAAPass.js';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import {
  GRADE_LUT_SIZE,
  NEUTRAL_GRADE,
  buildGradeLut,
  gradeChanged,
  type GradeParams,
} from './grade-lut';
import { SoftBloomPass } from './soft-bloom';

export type PostMode = 'none' | 'fxaa' | 'full';

/** What the atmosphere wants from the post chain this frame. */
export interface PostLook {
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
  vignetteOffset: number;
  vignetteDarkness: number;
  grade: GradeParams;
}

export function createPostLook(): PostLook {
  return {
    bloomStrength: 0.5,
    bloomRadius: 0.4,
    bloomThreshold: 2,
    vignetteOffset: 1,
    vignetteDarkness: 1,
    grade: { ...NEUTRAL_GRADE },
  };
}

/** Least time between two LUT rebuilds (s): mood blending drifts slowly. */
const LUT_REBUILD_S = 0.2;

const GRADE_VERTEX = /* glsl */ `
precision highp float;
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
in vec3 position;
in vec2 uv;
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}
`;

const GRADE_FRAGMENT = /* glsl */ `
precision highp float;
precision highp sampler3D;
uniform sampler2D tDiffuse;
uniform sampler2D tBloom;
uniform float uBloomStrength;
uniform sampler3D tLut;
uniform float uLutSize;
uniform vec2 uVignette;
uniform vec2 uResolution;
#include <tonemapping_pars_fragment>
#include <colorspace_pars_fragment>
in vec2 vUv;
out vec4 fragColor;
float ditherNoise( vec2 p ) {
  return fract( sin( dot( p, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
}
void main() {
  vec4 color = texture( tDiffuse, vUv );
  // Round 1: the soft bloom (quarter resolution, linear HDR) joins before tone mapping.
  if ( uBloomStrength > 0.0 ) color.rgb += texture( tBloom, vUv ).rgb * uBloomStrength;
  #if defined( ACES_FILMIC_TONE_MAPPING )
    color.rgb = ACESFilmicToneMapping( color.rgb );
  #elif defined( AGX_TONE_MAPPING )
    color.rgb = AgXToneMapping( color.rgb );
  #elif defined( NEUTRAL_TONE_MAPPING )
    color.rgb = NeutralToneMapping( color.rgb );
  #else
    color.rgb = clamp( color.rgb * toneMappingExposure, 0.0, 1.0 );
  #endif
  #ifdef SRGB_TRANSFER
    color = sRGBTransferOETF( color );
  #endif
  // Colour grade (display space).
  vec3 lutCoord = clamp( color.rgb, 0.0, 1.0 ) * ( ( uLutSize - 1.0 ) / uLutSize ) + 0.5 / uLutSize;
  color.rgb = texture( tLut, lutCoord ).rgb;
  // Vignette (as three's VignetteShader).
  vec2 uvv = ( vUv - vec2( 0.5 ) ) * vec2( uVignette.x );
  color.rgb = mix( color.rgb, vec3( 1.0 - uVignette.y ), dot( uvv, uvv ) );
  // Dither against banding in sky gradients and fog.
  color.rgb += ( ditherNoise( vUv * uResolution ) - 0.5 ) / 255.0;
  fragColor = vec4( color.rgb, 1.0 );
}
`;

/** Tone mapping + sRGB + LUT grade + vignette + dither in one full-screen pass. */
class GradeOutputPass extends Pass {
  readonly uniforms: Record<string, IUniform>;
  private readonly material: RawShaderMaterial;
  private readonly quad: FullScreenQuad;
  private readonly lut: Data3DTexture;
  private readonly lutData: Uint8Array;
  private toneMapping: ToneMapping | null = null;
  private colorSpace: string | null = null;

  constructor() {
    super();
    this.lutData = buildGradeLut(NEUTRAL_GRADE);
    this.lut = new Data3DTexture(this.lutData, GRADE_LUT_SIZE, GRADE_LUT_SIZE, GRADE_LUT_SIZE);
    this.lut.format = RGBAFormat;
    this.lut.type = UnsignedByteType;
    this.lut.minFilter = LinearFilter;
    this.lut.magFilter = LinearFilter;
    this.lut.wrapS = ClampToEdgeWrapping;
    this.lut.wrapT = ClampToEdgeWrapping;
    this.lut.wrapR = ClampToEdgeWrapping;
    this.lut.unpackAlignment = 1;
    this.lut.needsUpdate = true;
    this.uniforms = {
      tDiffuse: { value: null },
      tBloom: { value: null },
      uBloomStrength: { value: 0 },
      tLut: { value: this.lut },
      uLutSize: { value: GRADE_LUT_SIZE },
      toneMappingExposure: { value: 1 },
      uVignette: { value: new Vector2(1, 1) },
      uResolution: { value: new Vector2(1, 1) },
    };
    this.material = new RawShaderMaterial({
      name: 'post:grade-output',
      uniforms: this.uniforms,
      vertexShader: GRADE_VERTEX,
      fragmentShader: GRADE_FRAGMENT,
      glslVersion: GLSL3,
    });
    this.quad = new FullScreenQuad(this.material);
  }

  setGrade(params: GradeParams): void {
    buildGradeLut(params, GRADE_LUT_SIZE, this.lutData);
    this.lut.needsUpdate = true;
  }

  override setSize(width: number, height: number): void {
    (this.uniforms.uResolution!.value as Vector2).set(width, height);
  }

  override render(
    renderer: WebGLRenderer,
    writeBuffer: WebGLRenderTarget,
    readBuffer: WebGLRenderTarget,
  ): void {
    this.uniforms.tDiffuse!.value = readBuffer.texture;
    this.uniforms.toneMappingExposure!.value = renderer.toneMappingExposure;
    if (
      this.toneMapping !== renderer.toneMapping ||
      this.colorSpace !== renderer.outputColorSpace
    ) {
      this.toneMapping = renderer.toneMapping;
      this.colorSpace = renderer.outputColorSpace;
      const defines: Record<string, string> = {};
      if (ColorManagement.getTransfer(renderer.outputColorSpace) === SRGBTransfer) {
        defines.SRGB_TRANSFER = '';
      }
      if (renderer.toneMapping === ACESFilmicToneMapping) defines.ACES_FILMIC_TONE_MAPPING = '';
      else if (renderer.toneMapping === AgXToneMapping) defines.AGX_TONE_MAPPING = '';
      else if (renderer.toneMapping === NeutralToneMapping) defines.NEUTRAL_TONE_MAPPING = '';
      this.material.defines = defines;
      this.material.needsUpdate = true;
    }
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }

  override dispose(): void {
    this.material.dispose();
    this.quad.dispose();
    this.lut.dispose();
  }
}

export interface PostPipeline {
  readonly mode: PostMode;
  setMode(mode: PostMode): void;
  setSize(width: number, height: number, pixelRatio: number): void;
  /** M4.15: the target the scene itself is drawn into (null = the screen): picks the shader variants. */
  sceneTarget(): WebGLRenderTarget | null;
  /** Draws the frame (direct render in mode `none`). */
  render(dtS: number): void;
  /** Applies this frame's bloom/vignette/grade (the LUT is rebuilt at most every 0.2 s). */
  setLook(look: PostLook, dtS: number): void;
  dispose(): void;
}

export function createPostPipeline(
  renderer: WebGLRenderer,
  scene: Scene,
  camera: Camera,
): PostPipeline {
  let mode: PostMode = 'none';
  let composer: EffectComposer | null = null;
  let bloom: SoftBloomPass | null = null;
  let grade: GradeOutputPass | null = null;
  let width = 1;
  let height = 1;
  let ratio = 1;
  const appliedGrade: GradeParams = { ...NEUTRAL_GRADE };
  let pendingGrade = false;
  let sinceLutS = Infinity;

  const build = () => {
    composer?.dispose();
    bloom?.dispose();
    grade?.dispose();
    composer = null;
    bloom = null;
    grade = null;
    if (mode === 'none') return;
    composer = new EffectComposer(renderer);
    composer.setPixelRatio(ratio);
    composer.setSize(width, height);
    composer.addPass(new RenderPass(scene, camera));
    grade = new GradeOutputPass();
    grade.setGrade(appliedGrade);
    if (mode === 'full') {
      // Round 1: the soft bloom (quarter resolution, read by the grade pass) and FXAA after the
      // grade instead of three's UnrealBloom (full-resolution additive copy) and SMAA (three
      // passes): measured 24 → ~39 fps on the vista view at 1080p, same look under the glow.
      bloom = new SoftBloomPass();
      composer.addPass(bloom);
      grade.uniforms.tBloom!.value = bloom.texture;
      composer.addPass(grade);
      composer.addPass(new FXAAPass());
    } else {
      composer.addPass(grade);
      composer.addPass(new FXAAPass());
    }
    composer.setSize(width, height);
  };

  return {
    get mode() {
      return mode;
    },
    setMode(next) {
      if (next === mode) return;
      mode = next;
      build();
    },
    setSize(w, h, pixelRatio) {
      width = Math.max(1, w);
      height = Math.max(1, h);
      ratio = pixelRatio;
      if (composer) {
        composer.setPixelRatio(ratio);
        composer.setSize(width, height);
      }
    },
    sceneTarget: () => composer?.readBuffer ?? null,
    render(dtS) {
      if (composer) composer.render(dtS);
      else renderer.render(scene, camera);
    },
    setLook(look, dtS) {
      if (bloom) {
        bloom.strength = look.bloomStrength;
        bloom.radius = look.bloomRadius;
        bloom.threshold = look.bloomThreshold;
      }
      if (grade) grade.uniforms.uBloomStrength!.value = bloom ? look.bloomStrength : 0;
      if (grade) {
        (grade.uniforms.uVignette!.value as Vector2).set(
          look.vignetteOffset,
          look.vignetteDarkness,
        );
      }
      sinceLutS += dtS;
      if (gradeChanged(look.grade, appliedGrade)) pendingGrade = true;
      if (pendingGrade && sinceLutS >= LUT_REBUILD_S) {
        Object.assign(appliedGrade, look.grade);
        grade?.setGrade(appliedGrade);
        pendingGrade = false;
        sinceLutS = 0;
      }
    },
    dispose() {
      composer?.dispose();
      bloom?.dispose();
      grade?.dispose();
      composer = null;
    },
  };
}
