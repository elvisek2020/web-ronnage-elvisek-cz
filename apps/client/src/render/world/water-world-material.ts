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
 * M6.3: `sea` adds the open sea (`sea-shader.ts`); without it the shader is unchanged.
 */
import type { WaterDetail } from '@ronnage/content-schema';
import { Color, MeshLambertMaterial } from 'three';
import type { AtmosphereUniforms } from '../atmosphere';
import {
  ATMOSPHERE_UNIFORMS_GLSL,
  SLOW_NOISE_GLSL,
  WORLD_NOISE_GLSL,
  bindAtmosphereUniforms,
  bindNoise,
  glslFloat as f,
} from './shader-chunks';
import { SOUTH_CAMERA, southAt } from './south-look';
import {
  SEA_COLOR_GLSL,
  SEA_FOG_GLSL,
  SEA_GLITTER_GLSL,
  SEA_GRAD_GLSL,
  SEA_PARS_GLSL,
  SEA_RIPPLE_GLSL,
  harbourGlsl,
} from './sea-shader';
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
/** Share of the foam band the noise tears off or adds. */
const FOAM_TORN = 0.9;
/** Height of the sun (y of its direction) between which its glitter comes in. */
const SUN_UP: readonly [number, number] = [-0.02, 0.12];
/** Seconds of one flow phase (two phases cross-fade so ripples never stretch). */
const FLOW_PERIOD_S = 6;

export interface WorldWaterOptions {
  readonly uniforms: AtmosphereUniforms;
  /** Flow speed of level water (m/s, `world.water.flow_mps`). */
  readonly flowMps: number;
  /** Round 2: cheaper shader (medium): one ripple octave, no fine layer, no glints. */
  readonly lite?: boolean;
  /** M6.3: the open sea (needs the `waterSea` attribute): swell, surf, whitecaps, far horizon. */
  readonly sea?: boolean;
}

export interface WorldWaterMaterial {
  readonly material: MeshLambertMaterial;
  /** Time in seconds (frozen when not called: low quality, photo freeze). */
  setTime(seconds: number): void;
  dispose(): void;
}

/** Uniform values of a water look (linear colours), pure. */
export function worldWaterLook(detail: WaterDetail) {
  return {
    shallow: new Color(detail.shallow_color),
    deep: new Color(detail.deep_color),
    opacity: [detail.shallow_opacity, detail.deep_opacity],
    foam: new Color(detail.foam_color),
    foamWidth: Math.min((detail.foam_width_m / SHORE_RUN_M) * WATER_SHORE_DEPTH, 1),
    ripple: [detail.ripple_m, detail.ripple_strength],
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

const SEA_VERTEX_HEAD = `\nattribute vec3 ${WATER_ATTRIBUTES.sea};\nvarying vec3 vWaterSea;`;
const SEA_VERTEX_BODY = `\nvWaterSea = ${WATER_ATTRIBUTES.sea};`;

/**
 * Slope of the ripples (two noise octaves) at p: how much higher they are a step `e` along x and along z. The three points mostly lie in one cell
 * of the noise, so they share its corners (`wNoise3`); only where a step leaves the cell the next ones are worked out too.
 */
const RIPPLE_GLSL = `
vec3 wNoise3(vec2 p, float e) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 g = f + e;
  vec2 over = step(1.0, g);
  g -= over;
  vec2 u = f * f * (3.0 - 2.0 * f);
  vec2 v = g * g * (3.0 - 2.0 * g);
  vec4 c = fract(vec4(i, i + 1.0) * 0.1031);
  vec4 h = wHash4(c.xzxz, c.yyww);
  vec4 hx = h;
  vec4 hz = h;
  if (over.x + over.y > 0.0) {
    vec2 last = fract((i + 2.0) * 0.1031);
    vec4 k = wHash4(vec4(last.xx, c.xz), vec4(c.yw, last.yy));
    if (over.x > 0.0) hx = vec4(h.y, k.x, h.w, k.y);
    if (over.y > 0.0) hz = vec4(h.zw, k.zw);
  }
  vec4 along = mix(vec4(h.xz, hx.xz), vec4(h.yw, hx.yw), vec4(u.xx, v.xx));
  vec2 beside = mix(hz.xz, hz.yw, u.x);
  return mix(vec3(along.xz, beside.x), vec3(along.yw, beside.y), vec3(u.yy, v.y));
}
vec2 waterRippleGrad(vec2 p) {
  float e = 0.1;
#ifdef WATER_LITE
  vec3 h = wNoise3(p, e);
#else
  vec3 h = wNoise3(p, e) * 0.6 + wNoise3(p * 1.9 + 3.1, e * 1.9) * 0.4;
#endif
  return (h.yz - h.x) / e;
}
// \`wFbm\` of the slow noise, for the clouds in the water.
float waterFbm(vec2 p) {
  float sum = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 4; i++) {
    sum += amp * wNoiseSlow(p);
    p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.13;
    amp *= 0.5;
  }
  return sum / 0.9375;
}
// keep = share of the cells with a drop.
float waterRainRings(vec2 p, float t, float keep) {
  vec2 cell = floor(p);
  vec2 local = fract(p) - 0.5;
  float h = wHash(cell);
  if (wHash(cell + 11.7 + floor(t * 0.9 + h)) > keep) return 0.0;
  vec2 centre = vec2(wHash(cell + 7.1), wHash(cell + 3.3)) * 0.5 - 0.25;
  float phase = fract(t * 0.9 + h);
  float r = length(local - centre);
  float ring = smoothstep(0.05, 0.0, abs(r - phase * 0.45)) * (1.0 - phase);
  return ring;
}
`;

/** Fragment replacing `#include <color_fragment>` (tint, foam, opacity). */
function colorCode(sea: boolean): string {
  return [
    '#include <color_fragment>',
    'float waterT = wTime;',
    // The sheet over the shoals (`tide/sheet-material.ts`) lies over dry sand too, where nothing mirrors or glitters.
    'bool waterMirrors = true;',
    'bool waterGlitters = true;',
    'vec2 waterVel = vWaterFlow.xy * uWaterFlowScale;',
    // Two flow phases cross-fade: offsets stay bounded (no stretching), seams hidden by the fade.
    `float waterPh0 = fract(waterT / ${f(FLOW_PERIOD_S)});`,
    'float waterPh1 = fract(waterPh0 + 0.5);',
    'float waterMix = abs(waterPh0 - 0.5) * 2.0;',
    `vec2 waterOff0 = waterVel * (waterPh0 * ${f(FLOW_PERIOD_S)});`,
    `vec2 waterOff1 = waterVel * (waterPh1 * ${f(FLOW_PERIOD_S)}) + vec2(4.7, 1.9);`,
    'vec2 waterP = vWaterWorld.xz / uWaterRipple.x;',
    'vec2 waterGrad = vec2(0.0);',
    // Far out on the sea a ripple is finer than a pixel and nothing is left of it (`seaRipple`).
    sea ? `${SEA_RIPPLE_GLSL}\nif (seaRipple > 0.0 || seaW < 1.0) {` : '{',
    'waterGrad = mix(waterRippleGrad(waterP - waterOff0 / uWaterRipple.x), waterRippleGrad(waterP - waterOff1 / uWaterRipple.x), waterMix);',
    // Round 2: the fine ripple layer only without WATER_LITE (medium skips it: fill rate).
    '#ifndef WATER_LITE',
    'waterGrad += waterRippleGrad(waterP * 2.7 + waterT * 0.11) * 0.35;',
    '#endif',
    '}',
    sea ? SEA_GRAD_GLSL : '',
    // Round 4: a wider shallow band (the tint reaches further out before the deep colour).
    'float waterDepthT = smoothstep(0.1, 1.0, max(vWaterDepth, 0.0));',
    'vec3 waterColor = mix(uWaterShallow, uWaterDeep, waterDepthT);',
    'float waterAlpha = mix(uWaterOpacity.x, uWaterOpacity.y, waterDepthT);',
    `float waterShore = ${sea ? 'vWaterDepth + seaLap' : 'vWaterDepth'};`,
    'float waterFoam = 0.0;',
    // Every noise below is asked for only where the picture shows it: most water is far from a shore and no rapid.
    `if (waterShore < uWaterFoamWidth * ${f(1 + FOAM_TORN / 2)}) {`,
    '  float waterFoamN = wNoise(vWaterWorld.xz * 1.4 - waterOff0 * 1.2);',
    `  waterFoam = 1.0 - smoothstep(0.0, uWaterFoamWidth, waterShore + (waterFoamN - 0.5) * uWaterFoamWidth * ${f(FOAM_TORN)});`,
    '  waterFoam *= 0.6 + 0.4 * wNoise(vWaterWorld.xz * 3.1 + waterOff1 * 1.5);',
    // Round 4: the wider foam band breaks into patches (~2 m) instead of a solid rim.
    '  waterFoam *= 0.25 + 0.75 * smoothstep(0.3, 0.7, wNoise(vWaterWorld.xz * 0.45 + waterOff0 * 0.25));',
    '}',
    // White water on rapids: streaks along the flow.
    // M6.3: the river of the coast runs south: long thin streaks instead of round blotches.
    `float waterSouth = ${southAt('vWaterWorld.z')};`,
    'if (vWaterFlow.z > 0.0) {',
    '  vec2 waterStreak = mix(vec2(1.7), vec2(3.1, 0.62), waterSouth);',
    '  float waterRapidsN = mix(wNoise((vWaterWorld.xz - waterOff0) * waterStreak), wNoise((vWaterWorld.xz - waterOff1) * waterStreak), waterMix);',
    '  float waterRapids = vWaterFlow.z * smoothstep(0.55, 0.85, waterRapidsN * 0.7 + wNoise(vWaterWorld.xz * 4.1 + waterT * 0.7) * 0.3) * mix(0.85, 0.5, waterSouth);',
    '  waterFoam = max(waterFoam, waterRapids);',
    '}',
    // The Stříbrnice: green-brown shallows, a deep dark middle, a dark wet line at the banks and
    // only little white, or the river is one pale band.
    `float waterRiver = waterSouth${sea ? ' * (1.0 - seaW)' : ''};`,
    'if (waterRiver > 0.0) {',
    '  vec3 waterStream = mix(vec3(0.12, 0.19, 0.15), vec3(0.018, 0.06, 0.072), smoothstep(0.22, 0.85, vWaterDepth));',
    '  waterStream *= 0.82 + 0.36 * wNoise(vWaterWorld.xz * vec2(0.5, 0.17) - waterOff0 * 0.3);',
    '  waterStream *= 1.0 - 0.55 * (1.0 - smoothstep(0.02, 0.17, vWaterDepth));',
    '  waterColor = mix(waterColor, waterStream, waterRiver * 0.94);',
    '  waterAlpha = mix(waterAlpha, max(waterAlpha, 0.9), waterRiver * smoothstep(0.1, 0.5, vWaterDepth));',
    '  waterFoam *= 1.0 - 0.55 * waterRiver;',
    '}',
    'waterColor = mix(waterColor, uWaterFoam, waterFoam);',
    'waterAlpha = max(waterAlpha, waterFoam * 0.92);',
    sea ? SEA_COLOR_GLSL : '',
    // Rain rings bend the normal and add tiny bright crests.
    'float waterRain = 0.0;',
    'if (wWetness > 0.01) {',
    '  vec2 rp = vWaterWorld.xz * 1.6;',
    // M6.3: on the coast few rings, only where one is wider than a few pixels (never white noise).
    `  float waterRainS = ${SOUTH_CAMERA};`,
    '  float waterRainPx = max(length(dFdx(rp)), length(dFdy(rp)));',
    '  float waterRainK = mix(1.0, 0.3, waterRainS);',
    '  waterRain = (waterRainRings(rp, waterT, waterRainK) + waterRainRings(rp * 1.37 + 5.0, waterT * 1.13 + 0.4, waterRainK)) * wWetness;',
    '  waterRain *= mix(1.0, 1.0 - smoothstep(0.03, 0.11, waterRainPx), waterRainS);',
    '  waterGrad += vec2(dFdx(waterRain), dFdy(waterRain)) * 6.0;',
    '}',
    // Round 3: the water takes the scene key: its colour leans to the sky horizon's hue (sunset
    // water is not royal blue under a pink sky), brightness kept.
    sea
      ? 'vec3 waterHorizon = mix(uWaterHorizon, seaSoft(uWaterHorizon), seaW);'
      : '#define waterHorizon uWaterHorizon',
    'vec3 waterKey = waterHorizon / max(dot(waterHorizon, vec3(0.2126, 0.7152, 0.0722)), 0.02);',
    'waterColor *= mix(vec3(1.0), clamp(waterKey, vec3(0.3), vec3(1.8)), 0.55);',
    'diffuseColor.rgb *= waterColor;',
    'float waterEdge = smoothstep(-0.015, 0.01, waterShore);',
    'diffuseColor.a *= waterAlpha * waterEdge;',
  ].join('\n');
}

const NORMAL_CODE = [
  '#include <normal_fragment_maps>',
  'vec3 waterNormalW = normalize(vec3(-waterGrad.x * uWaterRipple.y * 0.35, 1.0, -waterGrad.y * uWaterRipple.y * 0.35));',
  'normal = normalize((viewMatrix * vec4(waterNormalW, 0.0)).xyz);',
].join('\n');

/**
 * The shadow of the clouds on this point, worked out once: the sun light of three's loop (`CLOUD_LIGHT_HOOK` of `height-fog.ts`) and the glitter
 * both ask for it, three noises each time.
 */
const SUN_CODE = [
  'float waterCloud = 1.0;',
  '#if defined( USE_FOG ) && defined( FOG_EXP2 )',
  'waterCloud = ronnageCloudShadowAt(vFogWorldPosition);',
  '#define ronnageCloudShadowAt(p) waterCloud',
  '#endif',
  '#include <lights_fragment_begin>',
  '#undef ronnageCloudShadowAt',
].join('\n');

/** Sky reflection and sun glitter; `sea` flattens the fresnel of rough water and its glitter. */
const lightsCode = (sea: boolean): string =>
  [
    '#include <lights_fragment_end>',
    '{',
    '  vec3 waterV = normalize(cameraPosition - vWaterWorld);',
    '  float waterNV = clamp(dot(waterNormalW, waterV), 0.0, 1.0);',
    // M6.3: rough open water never becomes a mirror at a grazing angle (mean slope of the waves).
    sea ? '  waterNV = mix(waterNV, sqrt(waterNV * waterNV + 0.05), seaW);' : '',
    '  float waterFresnel = 0.04 + 0.96 * pow(1.0 - min(waterNV, 1.0), 4.0);',
    '  vec3 waterR = reflect(-waterV, waterNormalW);',
    // Round 3: the real sky of the day cycle (horizon → zenith) plus the sun-glow lobe.
    // The Stříbrnice keeps its blue-green: a river that mirrors the bright horizon turned white.
    `  float waterCoast = ${southAt('vWaterWorld.z')}${sea ? ' * (1.0 - seaW)' : ''};`,
    '  waterFresnel = mix(waterFresnel, min(waterFresnel, 0.24), waterCoast);',
    '  if (waterMirrors) {',
    '  vec3 waterSkyColor = mix(uWaterHorizon, uWaterZenith, smoothstep(0.0, 0.6, waterR.y));',
    '  waterSkyColor += uWaterGlow * pow(max(dot(waterR, wSunDirection), 0.0), 8.0) * 1.4;',
    '  vec2 waterCloudUv = waterR.xz / max(waterR.y, 0.08) * 40.0 + vWaterWorld.xz * 0.15 + wCloudOffset * 0.3;',
    '#ifdef WATER_LITE',
    '  float waterCloudN = wNoiseSlow(waterCloudUv / 60.0) * 0.65 + wNoiseSlow(waterCloudUv / 29.0 + 3.0) * 0.35;',
    '#else',
    '  float waterCloudN = waterFbm(waterCloudUv / 60.0);',
    '#endif',
    '  float waterClouds = smoothstep(0.45, 0.85, waterCloudN) * clamp(wCloudCoverage + 0.25, 0.0, 1.0);',
    '  waterSkyColor = mix(waterSkyColor, uWaterHorizon * 1.15 + 0.02, waterClouds * 0.3);',
    // M6.3: colours of the sky are inverse tone mapped (very bright, over-saturated): the wide sea
    // reflects them compressed, below the bloom threshold and in the hue the sky shows.
    sea ? '  waterSkyColor = mix(waterSkyColor, seaSoft(waterSkyColor), seaW);' : '',
    '  waterSkyColor = mix(waterSkyColor, waterSkyColor / (1.0 + waterSkyColor * 2.6), waterCoast);',
    '  totalEmissiveRadiance += waterSkyColor * waterFresnel * 0.95;',
    '  }',
    // M6.3: only on the water: past the waterline a pale ghost of the sheet lay on the bank.
    '  diffuseColor.a = min(diffuseColor.a + waterFresnel * 0.6 * waterEdge, 1.0);',
    // Sun glitter: a sharp highlight and sparkling glints on the ripples.
    `  if (waterGlitters && wSunDirection.y > ${f(SUN_UP[0])}) {`,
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
    sea ? `  float waterTime = wTime;\n${SEA_GLITTER_GLSL}` : '',
    `  float waterSun = (waterSpec + waterGlint) * waterCloud * smoothstep(${f(SUN_UP[0])}, ${f(SUN_UP[1])}, wSunDirection.y);`,
    '  totalEmissiveRadiance += wSunColor * waterSun;',
    '  diffuseColor.a = min(diffuseColor.a + waterSun * 0.4 * waterEdge, 1.0);',
    '  }',
    '  totalEmissiveRadiance += vec3(0.9, 0.95, 1.0) * waterRain * 0.15;',
    '}',
  ].join('\n');

/** Shader water (medium/high, `waterDetail`). */
export function createWorldWaterMaterial(
  detail: WaterDetail,
  options: WorldWaterOptions,
): WorldWaterMaterial {
  const look = worldWaterLook(detail);
  const material = new MeshLambertMaterial({
    color: 0xffffff,
    transparent: true,
    depthWrite: false,
  });
  const sea = options.sea === true;
  material.name = sea ? 'water:world_sea' : 'water:world';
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
  material.customProgramCacheKey = () => `water-world${sea ? ':sea' : ''}${lite ? ':lite' : ''}`;
  material.onBeforeCompile = (shader) => {
    bindAtmosphereUniforms(shader, options.uniforms);
    bindNoise(shader);
    // The material clock (frozen in photo mode / without animation) instead of the global time.
    shader.uniforms.wTime = time;
    for (const [name, uniform] of Object.entries(uniforms)) shader.uniforms[name] = uniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\n${VERTEX_HEAD}${sea ? SEA_VERTEX_HEAD : ''}`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\n${VERTEX_BODY}${sea ? SEA_VERTEX_BODY : ''}`,
      );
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
          SLOW_NOISE_GLSL,
          RIPPLE_GLSL,
          sea ? SEA_PARS_GLSL : '',
        ].join('\n'),
      )
      .replace('#include <color_fragment>', colorCode(sea))
      .replace('#include <normal_fragment_maps>', NORMAL_CODE)
      .replace('#include <lights_fragment_begin>', SUN_CODE)
      .replace('#include <lights_fragment_end>', lightsCode(sea));
    if (sea) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <fog_fragment>',
        SEA_FOG_GLSL,
      );
    }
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

/** M6.3: the open sea of the plain look far from the shore, and what the night leaves of its light. */
const PLAIN_SEA_DEEP = new Color(0x4785a4);
const PLAIN_NIGHT = 0.27;
/**
 * The plain sea turns opaque and deep between these shore distances (m). Opaque first: through a thin
 * sheet the tiles of the bed drew their borders.
 */
const PLAIN_SEA_OPAQUE_M: readonly [number, number] = [2, 22];
const PLAIN_SEA_DEEP_M: readonly [number, number] = [2, 60];

/**
 * Plain translucent water (low quality, no shader detail): the M4.3 look. M6.3: with `coast` the water
 * south of the old zone darkens at night; `sea` (needs `waterSea`) makes it deeper and opaque away from
 * the shore, so the sheet beyond the zone edge joins it without a line.
 */
export function createPlainWaterMaterial(
  coast: {
    readonly uniforms: AtmosphereUniforms;
    readonly sea?: boolean;
    /** The sheet beyond the zone edge: there is no bed under it, so it never lets light through. */
    readonly outer?: boolean;
  } | null = null,
): MeshLambertMaterial {
  const material = new MeshLambertMaterial({
    color: 0x5d9ec2,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  });
  material.name = 'water:plain';
  if (!coast) return material;
  const sea = coast.sea === true;
  if (sea) material.name = 'water:plain_sea';
  material.customProgramCacheKey = () =>
    `water-plain:${sea ? 'sea' : 'coast'}${coast.outer ? ':outer' : ''}`;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uPlainNight = coast.uniforms.uNightLights;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\nvarying vec4 vPlain;\n${sea ? `attribute vec3 ${WATER_ATTRIBUTES.sea};` : ''}`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\nvPlain = vec4(${sea ? `${WATER_ATTRIBUTES.sea}.xy` : '0.0, 0.0'}, position.z, ${sea ? `${WATER_ATTRIBUTES.sea}.z` : '1.0'});`,
      );
    const [r, g, b] = [PLAIN_SEA_DEEP.r, PLAIN_SEA_DEEP.g, PLAIN_SEA_DEEP.b].map((v) =>
      f(Number(v.toFixed(4))),
    );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec4 vPlain;\nuniform float uPlainNight;',
      )
      .replace(
        '#include <color_fragment>',
        [
          '#include <color_fragment>',
          `float plainOut = clamp(vPlain.x, 0.0, 1.0) * max(smoothstep(${f(PLAIN_SEA_OPAQUE_M[0])}, ${f(PLAIN_SEA_OPAQUE_M[1])}, vPlain.y), ${harbourGlsl('vPlain.w')});`,
          `diffuseColor.rgb = mix(diffuseColor.rgb, vec3(${r}, ${g}, ${b}), clamp(vPlain.x, 0.0, 1.0) * smoothstep(${f(PLAIN_SEA_DEEP_M[0])}, ${f(PLAIN_SEA_DEEP_M[1])}, vPlain.y));`,
          coast.outer
            ? 'diffuseColor.a = 1.0;'
            : 'diffuseColor.a = mix(diffuseColor.a, 1.0, plainOut);',
        ].join('\n'),
      )
      // After the lights: the blue night sky lit the flat water like a lamp.
      .replace(
        '#include <opaque_fragment>',
        [
          `outgoingLight *= mix(1.0, ${f(PLAIN_NIGHT)}, uPlainNight * ${southAt('vPlain.z')});`,
          '#include <opaque_fragment>',
        ].join('\n'),
      );
  };
  return material;
}
