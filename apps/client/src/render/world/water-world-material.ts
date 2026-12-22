/**
 * M6.2 water shader (docs/milestones/M6.2.md §10.5): transparent Lambert patched in
 * `onBeforeCompile` (lights, shadows and W4's fog keep working):
 * - depth tint shallow → deep and opacity from `waterDepth`, the surface fading out exactly at the
 *   waterline; shore foam and white water on rapids (`waterFlow.z`);
 * - ripples advected along the per-vertex flow with two cross-faded phases (rivers flow along
 *   their course without the texture stretching over time);
 * - fresnel reflection of the sky (the atmosphere's fog/horizon colour towards a deeper zenith,
 *   soft reflected clouds), sun glitter (a sharp highlight plus sparkling glints), cloud shadows;
 * - rain rings while `uWetness` > 0 (expanding rings in a jittered grid bend the normal).
 * `waterDetail` off (low) uses a plain translucent Lambert in the stream colour.
 */
import type { WaterDetail } from '@ronnage/content-schema';
import { Color, MeshLambertMaterial } from 'three';
import type { AtmosphereUniforms } from '../atmosphere';
import {
  ATMOSPHERE_UNIFORMS_GLSL,
  WORLD_NOISE_GLSL,
  bindAtmosphereUniforms,
  glslFloat as f,
} from './shader-chunks';
import { WATER_ATTRIBUTES, WATER_DRIFT, WATER_SHORE_DEPTH } from './water-surfaces';

/** Fallback look without environment.yaml (the M4.3.1 values). */
export const DEFAULT_WATER_DETAIL: WaterDetail = {
  shallow_color: '#6aaabb',
  deep_color: '#2f6e86',
  shallow_opacity: 0.4,
  deep_opacity: 0.86,
  foam_color: '#f1f6f4',
  foam_width_m: 0.6,
  ripple_m: 1.6,
  ripple_strength: 0.5,
  ford_color: '#5fb0bd',
  ford_opacity: 0.4,
};

/** Horizontal run (m) of the shore band between the waterline and the first bed vertex. */
const SHORE_RUN_M = 0.75;
/** Seconds of one flow phase (two phases cross-fade so ripples never stretch). */
const FLOW_PERIOD_S = 6;

export interface WorldWaterOptions {
  readonly uniforms: AtmosphereUniforms;
  /** Flow speed of level water (m/s, `world.water.flow_mps`). */
  readonly flowMps: number;
  /** Ford surface: own colour and opacity, calmer ripples, no foam. */
  readonly ford: boolean;
  /** Round 2: cheaper shader (medium): one ripple octave, no fine layer, no glints. */
  readonly lite?: boolean;
}

export interface WorldWaterMaterial {
  readonly material: MeshLambertMaterial;
  /** Time in seconds (frozen when not called: low quality, photo freeze). */
  setTime(seconds: number): void;
  dispose(): void;
}

/** Uniform values of a water look (linear colours), pure. */
export function worldWaterLook(detail: WaterDetail, ford: boolean) {
  const shallow = new Color(ford ? detail.ford_color : detail.shallow_color);
  const deep = new Color(ford ? detail.ford_color : detail.deep_color);
  return {
    shallow,
    deep,
    opacity: ford
      ? [detail.ford_opacity, detail.ford_opacity]
      : [detail.shallow_opacity, detail.deep_opacity],
    foam: new Color(detail.foam_color),
    foamWidth: ford ? 0 : Math.min((detail.foam_width_m / SHORE_RUN_M) * WATER_SHORE_DEPTH, 1),
    ripple: [detail.ripple_m, detail.ripple_strength * (ford ? 0.5 : 1)],
  };
}

const VERTEX_HEAD = [
  `attribute float ${WATER_ATTRIBUTES.depth};`,
  `attribute vec3 ${WATER_ATTRIBUTES.flow};`,
  'varying float vWaterDepth;',
  'varying vec3 vWaterFlow;',
  'varying vec3 vWaterWorld;',
].join('\n');

const VERTEX_BODY = [
  `vWaterDepth = ${WATER_ATTRIBUTES.depth};`,
  `vWaterFlow = ${WATER_ATTRIBUTES.flow};`,
  'vWaterWorld = position;',
].join('\n');

/** Ripple height (two noise octaves) at p advected by `offset`. */
const RIPPLE_GLSL = `
float waterRipple(vec2 p) {
#ifdef WATER_LITE
  return wNoise(p);
#else
  return wNoise(p) * 0.6 + wNoise(p * 1.9 + 3.1) * 0.4;
#endif
}
vec2 waterRippleGrad(vec2 p) {
  float e = 0.1;
  float h = waterRipple(p);
  return vec2(waterRipple(p + vec2(e, 0.0)) - h, waterRipple(p + vec2(0.0, e)) - h) / e;
}
float waterRainRings(vec2 p, float t) {
  vec2 cell = floor(p);
  vec2 local = fract(p) - 0.5;
  float h = wHash(cell);
  vec2 centre = vec2(wHash(cell + 7.1), wHash(cell + 3.3)) * 0.5 - 0.25;
  float phase = fract(t * 0.9 + h);
  float r = length(local - centre);
  float ring = smoothstep(0.05, 0.0, abs(r - phase * 0.45)) * (1.0 - phase);
  return ring;
}
`;

/** Fragment replacing `#include <color_fragment>` (tint, foam, opacity). */
function colorCode(ford: boolean): string {
  return [
    '#include <color_fragment>',
    'float waterT = wTime;',
    'vec2 waterVel = vWaterFlow.xy * uWaterFlowScale;',
    // Two flow phases cross-fade: offsets stay bounded (no stretching), seams hidden by the fade.
    `float waterPh0 = fract(waterT / ${f(FLOW_PERIOD_S)});`,
    'float waterPh1 = fract(waterPh0 + 0.5);',
    'float waterMix = abs(waterPh0 - 0.5) * 2.0;',
    `vec2 waterOff0 = waterVel * (waterPh0 * ${f(FLOW_PERIOD_S)});`,
    `vec2 waterOff1 = waterVel * (waterPh1 * ${f(FLOW_PERIOD_S)}) + vec2(4.7, 1.9);`,
    'vec2 waterP = vWaterWorld.xz / uWaterRipple.x;',
    'vec2 waterGrad = mix(waterRippleGrad(waterP - waterOff0 / uWaterRipple.x), waterRippleGrad(waterP - waterOff1 / uWaterRipple.x), waterMix);',
    // Round 2: the fine ripple layer only without WATER_LITE (medium skips it: fill rate).
    '#ifndef WATER_LITE',
    'waterGrad += waterRippleGrad(waterP * 2.7 + waterT * 0.11) * 0.35;',
    '#endif',
    // Round 4: a wider shallow band (the tint reaches further out before the deep colour).
    'float waterDepthT = smoothstep(0.1, 1.0, max(vWaterDepth, 0.0));',
    'vec3 waterColor = mix(uWaterShallow, uWaterDeep, waterDepthT);',
    'float waterAlpha = mix(uWaterOpacity.x, uWaterOpacity.y, waterDepthT);',
    ford
      ? ''
      : [
          'float waterFoamN = wNoise(vWaterWorld.xz * 1.4 - waterOff0 * 1.2);',
          'float waterFoam = 1.0 - smoothstep(0.0, uWaterFoamWidth, vWaterDepth + (waterFoamN - 0.5) * uWaterFoamWidth * 0.9);',
          'waterFoam *= 0.6 + 0.4 * wNoise(vWaterWorld.xz * 3.1 + waterOff1 * 1.5);',
          // Round 4: the wider foam band breaks into patches (~2 m) instead of a solid rim.
          'waterFoam *= 0.25 + 0.75 * smoothstep(0.3, 0.7, wNoise(vWaterWorld.xz * 0.45 + waterOff0 * 0.25));',
          // White water on rapids: streaks along the flow.
          'float waterRapidsN = mix(wNoise((vWaterWorld.xz - waterOff0) * vec2(1.7, 1.7)), wNoise((vWaterWorld.xz - waterOff1) * vec2(1.7, 1.7)), waterMix);',
          'float waterRapids = vWaterFlow.z * smoothstep(0.55, 0.85, waterRapidsN * 0.7 + wNoise(vWaterWorld.xz * 4.1 + waterT * 0.7) * 0.3) * 0.85;',
          'waterFoam = max(waterFoam, waterRapids);',
          'waterColor = mix(waterColor, uWaterFoam, waterFoam);',
          'waterAlpha = max(waterAlpha, waterFoam * 0.92);',
        ].join('\n'),
    // Rain rings bend the normal and add tiny bright crests.
    'float waterRain = 0.0;',
    'if (wWetness > 0.01) {',
    '  vec2 rp = vWaterWorld.xz * 1.6;',
    '  waterRain = (waterRainRings(rp, waterT) + waterRainRings(rp * 1.37 + 5.0, waterT * 1.13 + 0.4)) * wWetness;',
    '  waterGrad += vec2(dFdx(waterRain), dFdy(waterRain)) * 6.0;',
    '}',
    // Round 3: the water takes the scene key: its colour leans to the sky horizon's hue (sunset
    // water is not royal blue under a pink sky), brightness kept.
    'vec3 waterKey = uWaterHorizon / max(dot(uWaterHorizon, vec3(0.2126, 0.7152, 0.0722)), 0.02);',
    'waterColor *= mix(vec3(1.0), clamp(waterKey, vec3(0.3), vec3(1.8)), 0.55);',
    'diffuseColor.rgb *= waterColor;',
    'diffuseColor.a *= waterAlpha * smoothstep(-0.015, 0.01, vWaterDepth);',
  ].join('\n');
}

const NORMAL_CODE = [
  '#include <normal_fragment_maps>',
  'vec3 waterNormalW = normalize(vec3(-waterGrad.x * uWaterRipple.y * 0.35, 1.0, -waterGrad.y * uWaterRipple.y * 0.35));',
  'normal = normalize((viewMatrix * vec4(waterNormalW, 0.0)).xyz);',
].join('\n');

const LIGHTS_CODE = [
  '#include <lights_fragment_end>',
  '{',
  // Diffuse sun light is cloud-shadowed by W4's fog chunk already; the glitter follows it.
  '  float waterCloud = W_CLOUD(vWaterWorld.xz);',
  '  vec3 waterV = normalize(cameraPosition - vWaterWorld);',
  '  float waterFresnel = 0.04 + 0.96 * pow(1.0 - clamp(dot(waterNormalW, waterV), 0.0, 1.0), 4.0);',
  '  vec3 waterR = reflect(-waterV, waterNormalW);',
  // Round 3: the real sky of the day cycle (horizon → zenith) plus the sun-glow lobe.
  '  vec3 waterSkyColor = mix(uWaterHorizon, uWaterZenith, smoothstep(0.0, 0.6, waterR.y));',
  '  waterSkyColor += uWaterGlow * pow(max(dot(waterR, wSunDirection), 0.0), 8.0) * 1.4;',
  '  vec2 waterCloudUv = waterR.xz / max(waterR.y, 0.08) * 40.0 + vWaterWorld.xz * 0.15 + wCloudOffset * 0.3;',
  '#ifdef WATER_LITE',
  '  float waterCloudN = wNoise(waterCloudUv / 60.0) * 0.65 + wNoise(waterCloudUv / 29.0 + 3.0) * 0.35;',
  '#else',
  '  float waterCloudN = wFbm(waterCloudUv / 60.0);',
  '#endif',
  '  float waterClouds = smoothstep(0.45, 0.85, waterCloudN) * clamp(wCloudCoverage + 0.25, 0.0, 1.0);',
  '  waterSkyColor = mix(waterSkyColor, uWaterHorizon * 1.15 + 0.02, waterClouds * 0.3);',
  '  totalEmissiveRadiance += waterSkyColor * waterFresnel * 0.95;',
  '  diffuseColor.a = min(diffuseColor.a + waterFresnel * 0.6, 1.0);',
  // Sun glitter: a sharp highlight and sparkling glints on the ripples.
  '  vec3 waterH = normalize(wSunDirection + waterV);',
  '  float waterNH = clamp(dot(waterNormalW, waterH), 0.0, 1.0);',
  '  float waterSpec = pow(waterNH, 220.0) * 2.5 + pow(waterNH, 40.0) * 0.12;',
  '#ifdef WATER_LITE',
  '  float waterGlint = 0.0;',
  '#else',
  '  vec2 waterGlintCell = vWaterWorld.xz * 5.0 + floor(wTime * 3.0) * 1.7;',
  '  float waterGlintDot = 1.0 - smoothstep(0.08, 0.3, length(fract(waterGlintCell) - 0.5));',
  '  float waterGlint = step(0.988, wHash(floor(waterGlintCell))) * waterGlintDot * pow(waterNH, 12.0) * 1.6;',
  '#endif',
  '  float waterSun = (waterSpec + waterGlint) * waterCloud * smoothstep(-0.02, 0.12, wSunDirection.y);',
  '  totalEmissiveRadiance += wSunColor * waterSun;',
  '  totalEmissiveRadiance += vec3(0.9, 0.95, 1.0) * waterRain * 0.15;',
  '  diffuseColor.a = min(diffuseColor.a + waterSun * 0.4, 1.0);',
  '}',
].join('\n');

/** Shader water (medium/high, `waterDetail`). */
export function createWorldWaterMaterial(
  detail: WaterDetail,
  options: WorldWaterOptions,
): WorldWaterMaterial {
  const look = worldWaterLook(detail, options.ford);
  const material = new MeshLambertMaterial({
    color: 0xffffff,
    transparent: true,
    depthWrite: false,
  });
  material.name = options.ford ? 'water:world_ford' : 'water:world';
  const time = { value: 0 };
  const uniforms: Record<string, { value: unknown }> = {
    uWaterShallow: { value: look.shallow },
    uWaterDeep: { value: look.deep },
    uWaterOpacity: { value: look.opacity },
    uWaterFoam: { value: look.foam },
    uWaterFoamWidth: { value: look.foamWidth },
    uWaterRipple: { value: look.ripple },
    uWaterFlowScale: { value: options.flowMps / WATER_DRIFT },
    // Round 3: the reflected sky of the day cycle (by reference).
    uWaterHorizon: options.uniforms.uSkyHorizon,
    uWaterZenith: options.uniforms.uSkyZenith,
    uWaterGlow: options.uniforms.uSkyGlow,
  };
  const lite = options.lite === true;
  if (lite) material.defines = { WATER_LITE: '' };
  material.customProgramCacheKey = () =>
    `${options.ford ? 'water-world:ford' : 'water-world'}${lite ? ':lite' : ''}`;
  material.onBeforeCompile = (shader) => {
    bindAtmosphereUniforms(shader, options.uniforms);
    // The material clock (frozen in photo mode / without animation) instead of the global time.
    shader.uniforms.wTime = time;
    for (const [name, uniform] of Object.entries(uniforms)) shader.uniforms[name] = uniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_HEAD}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERTEX_BODY}`);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        [
          '#include <common>',
          'uniform vec3 uWaterShallow;',
          'uniform vec3 uWaterDeep;',
          'uniform vec2 uWaterOpacity;',
          'uniform vec3 uWaterFoam;',
          'uniform float uWaterFoamWidth;',
          'uniform vec2 uWaterRipple;',
          'uniform float uWaterFlowScale;',
          'uniform vec3 uWaterHorizon;',
          'uniform vec3 uWaterZenith;',
          'uniform vec3 uWaterGlow;',
          'varying float vWaterDepth;',
          'varying vec3 vWaterFlow;',
          'varying vec3 vWaterWorld;',
          ATMOSPHERE_UNIFORMS_GLSL,
          WORLD_NOISE_GLSL,
          RIPPLE_GLSL,
        ].join('\n'),
      )
      .replace('#include <color_fragment>', colorCode(options.ford))
      .replace('#include <normal_fragment_maps>', NORMAL_CODE)
      .replace('#include <lights_fragment_end>', LIGHTS_CODE);
  };
  return {
    material,
    setTime(seconds) {
      time.value = seconds;
    },
    dispose() {
      material.dispose();
    },
  };
}

/** Plain translucent water (low quality, no shader detail): the M4.3 look. */
export function createPlainWaterMaterial(ford: boolean): MeshLambertMaterial {
  const material = new MeshLambertMaterial({
    color: ford ? 0x6fb4cf : 0x5d9ec2,
    transparent: true,
    opacity: ford ? 0.4 : 0.72,
    depthWrite: false,
  });
  material.name = ford ? 'water:plain_ford' : 'water:plain';
  return material;
}
