/**
 * M6.3 sea variant of the water shader (docs/milestones/M6.3.md §3.4): GLSL added to
 * `water-world-material.ts` when `sea` is on. The same material draws the sea inside the zone
 * (`water-layer.ts`) and beyond it (`sea.ts`), so the zone edge has no seam. Per vertex it reads
 * `waterSea` = weight (0 = river or lake look), shore distance (m) and beach share (`sea-field.ts`):
 * - long swell towards the shore and ripples that fade with the pixel footprint (no far aliasing);
 * - turquoise shallows → deep blue, broad cat's paws, whitecaps offshore, surf rolling onto beaches;
 * - a rough-water fresnel (a dark horizon line instead of a mirror) and a glitter path;
 * - the far end melts into the sky's own horizon colour (`SEA_FOG_GLSL`).
 */
import { Color } from 'three';
import { glslFloat as f, glslVec3 } from './shader-chunks';

const linear = (hex: number): string => {
  const c = new Color(hex);
  return glslVec3(Number(c.r.toFixed(4)), Number(c.g.toFixed(4)), Number(c.b.toFixed(4)));
};

/** Look of the open sea (presentation only). */
export const SEA_LOOK = {
  shallow: 0x5cb3ae,
  middle: 0x3c8f9c,
  deep: 0x2c5c72,
  /** Shore distances (m) of the colour bands: shallow → middle, middle → deep. */
  bands: [2, 18, 60] as const,
  /** The sea bed shows through only this close to the shore (m). */
  opaqueM: [3, 20] as const,
  /**
   * Beside a quay or a pier (share of beach under these, rock has 0.48) the harbour is deep and hides its bed from the wall on: the steep
   * bed behind the masonry (`harbour-bed.ts`) drew its outline over the pale sand as a broken line in the water.
   */
  harbourBeach: [0.08, 0.42] as const,
  /** Distance between two breakers (m) and their rate (waves per second). */
  surfLengthM: 9,
  surfRate: 0.12,
  /** Surf starts this far out (m) and is strongest nearer than the second value. */
  surfReachM: [30, 12] as const,
  /** The sea melts into the sky's horizon colour between these camera distances (m). */
  horizonM: [430, 1150] as const,
  /** Last soft edge before the far plane of the camera (m). */
  endM: [1330, 1480] as const,
  /** The swell flattens between these camera distances (m): far crests drew even stripes. */
  swellM: [90, 300] as const,
} as const;

/** 1 = the water of a harbour, 0 = off a beach or rocks, for the share of beach `beach`. */
export const harbourGlsl = (beach: string): string =>
  `(1.0 - smoothstep(${f(SEA_LOOK.harbourBeach[0])}, ${f(SEA_LOOK.harbourBeach[1])}, ${beach}))`;

/** Swell waves: direction (x, z), length (m), speed (m/s), slope. */
const SWELL: ReadonlyArray<readonly [number, number, number, number, number]> = [
  [0.17, -0.985, 24, 4.4, 0.075],
  [-0.42, -0.907, 13.5, 3.2, 0.06],
  [0.64, -0.768, 7.3, 2.3, 0.045],
];

/** A wave goes while a pixel covers these shares of its length. */
const SWELL_PX: readonly [number, number] = [0.05, 0.24];

export const SEA_PARS_GLSL = `
varying vec3 vWaterSea;
// Compresses an inverse tone mapped sky colour back towards its displayed hue.
vec3 seaSoft(vec3 c) {
  return c / (1.0 + c * 0.42);
}
// Slope of the swell at p (xy) and the height share of its crests (z, −1…1).
vec3 seaSwell(vec2 p, float t, float px) {
  vec2 q = p + 26.0 * vec2(wNoise(p / 83.0), wNoise(p / 83.0 + 9.1)) + 7.0 * vec2(wNoise(p / 31.0 + 3.0), wNoise(p / 31.0 + 5.2));
  float group = 0.25 + 1.3 * wNoise(p * vec2(0.012, 0.022) + vec2(0.0, t * 0.05));
  vec3 sum = vec3(0.0);
${SWELL.map(([dx, dz, length, speed, slope]) => {
  const k = (Math.PI * 2) / length;
  return [
    '  {',
    `    float a = dot(vec2(${f(dx)}, ${f(dz)}), q) * ${f(Number(k.toFixed(5)))} - t * ${f(Number((k * speed).toFixed(5)))};`,
    `    float w = 1.0 - smoothstep(${f(length * SWELL_PX[0])}, ${f(length * SWELL_PX[1])}, px);`,
    `    sum += vec3(vec2(${f(dx)}, ${f(dz)}) * cos(a) * ${f(slope)}, sin(a) * ${f(Number((slope / 0.18).toFixed(3)))}) * w;`,
    '  }',
  ].join('\n');
}).join('\n')}
  return sum * group;
}
`;

/** Before the ripple gradient: the terms that say whether there is any. */
export const SEA_RIPPLE_GLSL = [
  'float seaW = clamp(vWaterSea.x, 0.0, 1.0);',
  'float seaD = vWaterSea.y;',
  'float seaPx = max(length(dFdx(vWaterWorld.xz)), length(dFdy(vWaterWorld.xz)));',
  'float seaRipple = 1.0 - smoothstep(0.3, 1.5, seaPx);',
].join('\n');

/** After the ripple gradient (`waterGrad`): declares the sea terms used further down. */
export const SEA_GRAD_GLSL = [
  // Where the longest wave is finer than a few pixels there is no swell.
  'vec3 seaWave = vec3(0.0);',
  `if (seaPx < ${f(Number((Math.max(...SWELL.map(([, , length]) => length)) * SWELL_PX[1]).toFixed(3)))} && seaW > 0.0) {`,
  'seaWave = seaSwell(vWaterWorld.xz, waterT, seaPx);',
  `seaWave *= mix(1.0, 0.16, smoothstep(${f(SEA_LOOK.swellM[0])}, ${f(SEA_LOOK.swellM[1])}, length(vWaterWorld - cameraPosition) * (0.8 + 0.4 * wNoise(vWaterWorld.xz / 57.0))));`,
  // Near the shore the swell shortens into the surf.
  'seaWave *= mix(0.35, 1.0, smoothstep(2.0, 24.0, seaD));',
  '}',
  'waterGrad = mix(waterGrad, waterGrad * seaRipple * 0.8 + seaWave.xy / (uWaterRipple.y * 0.35), seaW);',
  'float seaPhase = 0.0;',
  'float seaLap = 0.0;',
  // Only before a natural shore, as far out as the surf begins (the water is at its deepest long before that).
  `if (vWaterSea.z > 0.0 && seaD < ${f(SEA_LOOK.surfReachM[0])}) {`,
  // Phase of the breakers: lines of equal phase run towards the shore. It ends in `floor`, a hard edge, where the steps of the filter
  // of `wNoiseSlow` would be a staircase: both noises are computed.
  '  float seaAlong = wNoise(vWaterWorld.xz / 17.0) * 1.5 + wNoise(vWaterWorld.xz / 5.0) * 0.22;',
  `  seaPhase = waterT * ${f(SEA_LOOK.surfRate)} + seaAlong;`,
  // The waterline laps up and down the beach with every breaker.
  '  seaLap = vWaterSea.z * seaW * (0.13 * sin(seaPhase * 6.28318 + 1.2) + 0.16 * (wNoise(vWaterWorld.xz / 1.9) - 0.5));',
  '}',
].join('\n');

/** After the shared colour, alpha and foam: the look of the sea, weighted by `seaW`. */
export const SEA_COLOR_GLSL = [
  'if (seaW > 0.001) {',
  '  float seaOut = seaD + (wNoiseSlow(vWaterWorld.xz / 21.0) - 0.5) * 12.0 * smoothstep(3.0, 22.0, seaD);',
  `  vec3 seaColor = mix(${linear(SEA_LOOK.shallow)}, ${linear(SEA_LOOK.middle)}, smoothstep(${f(SEA_LOOK.bands[0])}, ${f(SEA_LOOK.bands[1])}, seaOut));`,
  `  seaColor = mix(seaColor, ${linear(SEA_LOOK.deep)}, smoothstep(${f(SEA_LOOK.bands[1])}, ${f(SEA_LOOK.bands[2])}, seaOut));`,
  // Cat's paws: broad darker and lighter fields drawn out along the shore.
  '  float seaPaws = wNoiseSlow(vWaterWorld.xz * vec2(0.006, 0.017) + vec2(waterT * 0.004, 0.0)) * 0.65 + wNoiseSlow(vWaterWorld.xz * vec2(0.021, 0.05) - waterT * 0.012) * 0.35;',
  '  seaColor *= 0.72 + 0.56 * seaPaws;',
  // The night sea is dark: the lamps and the moon draw on it.
  '  seaColor *= 1.0 - 0.62 * wNightLights;',
  // Light through the crests.
  '  seaColor += vec3(0.01, 0.075, 0.07) * (1.0 - 0.8 * wNightLights) * smoothstep(0.1, 0.8, seaWave.z);',
  '  waterColor = mix(waterColor, seaColor, seaW);',
  `  waterAlpha = mix(waterAlpha, mix(max(waterAlpha, 0.55), 1.0, max(smoothstep(${f(SEA_LOOK.opaqueM[0])}, ${f(SEA_LOOK.opaqueM[1])}, seaD), ${harbourGlsl('vWaterSea.z')})), seaW);`,
  // Surf: a sharp front towards the shore, a trail of lace behind it, broken along the wave.
  // The waterline: lace on a beach, a thin broken line at quays and rock.
  // At a wall (quay, pier, rock) a dark wet line with small ripples and no lace.
  '  if (seaD < 1.45) {',
  '    float seaWall = (1.0 - vWaterSea.z) * (1.0 - smoothstep(0.1, 1.1, seaD + 0.7 * (wNoise(vWaterWorld.xz * 2.7 + vec2(waterT * 0.35, -waterT * 0.2)) - 0.5)));',
  '    waterColor *= 1.0 - 0.5 * seaWall * seaW;',
  '  }',
  '  float seaFoam = waterFoam * mix(0.32, 0.95, vWaterSea.z) * (1.0 - smoothstep(0.04, mix(0.26, 0.5, vWaterSea.z), vWaterDepth + seaLap));',
  `  float seaSurf = vWaterSea.z * smoothstep(${f(SEA_LOOK.surfReachM[0])}, ${f(SEA_LOOK.surfReachM[1])}, seaD);`,
  '  if (seaSurf > 0.001) {',
  '    float seaLace = smoothstep(0.34, 0.7, wNoise(vWaterWorld.xz * 1.15 + vec2(0.0, waterT * 0.2)) * 0.6 + wNoise(vWaterWorld.xz * 2.9 - waterT * 0.13) * 0.4);',
  `    float s = seaD / ${f(SEA_LOOK.surfLengthM)} + seaPhase;`,
  '    float wave = floor(s);',
  '    float behind = s - wave;',
  '    float run = smoothstep(0.3, 0.62, wNoiseSlow(vec2(vWaterWorld.x / 13.0, wave * 5.3 + vWaterWorld.z / 60.0)));',
  // A ragged front: the noise eats into it, so no breaker ends in a clean edge.
  '    float torn = wNoise(vWaterWorld.xz * 0.62 + vec2(waterT * 0.05, 0.0)) * 0.6 + wNoise(vWaterWorld.xz * 2.3) * 0.4;',
  '    float front = 1.0 - smoothstep(0.01, 0.12, behind + 0.2 * (torn - 0.35));',
  // It rises over the last half metre instead of starting with a step.
  '    float crest = smoothstep(0.91, 1.0, behind + 0.06 * (torn - 0.5)) * seaLace;',
  '    float trail = (1.0 - smoothstep(0.05, 0.75, behind)) * seaLace;',
  // Thin over deep water, full only where the wave feels the ground.
  '    float shoal = 0.35 + 0.65 * (1.0 - smoothstep(0.35, 0.95, vWaterDepth));',
  '    seaFoam = max(seaFoam, max(max(front * (0.3 + 0.6 * seaLace), crest * 0.5), trail * 0.55) * run * seaSurf * shoal * 0.86);',
  // The breaker itself stands up: a darker, greener face just before the front.
  '    waterColor *= 1.0 - 0.24 * smoothstep(0.72, 0.9, behind) * (1.0 - smoothstep(0.93, 1.0, behind)) * run * seaSurf * seaW;',
  '  }',
  // Rough weather: a broad wash on the beach, torn at its outer rim, that runs up and falls back.
  '  float seaRough = clamp(wWetness * 1.5, 0.0, 1.0) * smoothstep(0.12, 0.5, vWaterSea.z);',
  '  if (seaRough > 0.01) {',
  '    float washReach = 6.4 + 2.4 * sin(seaPhase * 6.28318 + 0.6) + 8.0 * (wNoise(vWaterWorld.xz / 4.3 + waterT * 0.05) - 0.5);',
  '    float wash = 1.0 - smoothstep(washReach * 0.45, washReach, seaD);',
  '    float washTorn = wNoise(vWaterWorld.xz * 0.9 + vec2(waterT * 0.12, -waterT * 0.2)) * 0.55 + wNoise(vWaterWorld.xz * 3.3 + waterT * 0.25) * 0.45;',
  '    wash *= mix(smoothstep(0.42, 0.62, washTorn), 1.0, smoothstep(0.6, 1.0, wash) * 0.7);',
  '    seaFoam = max(seaFoam, wash * seaRough * 0.9);',
  '  }',
  // Whitecaps on the open water.
  '  float seaCaps = smoothstep(22.0, 48.0, seaD) * (1.0 - 0.8 * smoothstep(0.6, 2.4, seaPx));',
  '  if (seaCaps > 0.0) seaCaps *= smoothstep(0.56, 0.8, wNoiseSlow(vWaterWorld.xz * vec2(0.035, 0.09) + vec2(0.0, waterT * 0.1)));',
  '  if (seaCaps > 0.0) {',
  '    seaCaps *= (0.5 + 0.5 * wWetness) * smoothstep(0.64, 0.84, wNoise(vWaterWorld.xz * vec2(0.42, 1.5) + vec2(0.0, waterT * 0.6)) * 0.72 + wNoise(vWaterWorld.xz * vec2(1.3, 3.1)) * 0.28 + 0.1 * seaWave.z);',
  '    seaFoam = max(seaFoam, seaCaps);',
  '  }',
  '  waterColor = mix(waterColor, uWaterFoam * 0.95, clamp(seaFoam * seaW, 0.0, 1.0));',
  '  waterAlpha = max(waterAlpha, seaFoam * seaW);',
  '}',
].join('\n');

/** Sun glitter of the sea: slopes at the scale of the pixel, so the path of light never aliases. */
export const SEA_GLITTER_GLSL = [
  '  if (seaW > 0.001) {',
  '    float seaSpark = 0.0;',
  // How near the slopes can come to a mirror of the sun at the very most: looking away from it nothing sparkles, and the noise is not asked.
  '    if (waterH.y + (0.39 + 0.5 * length(waterNormalW.xz)) * length(waterH.xz) > 0.84) {',
  '    float seaL = log2(max(seaPx, 0.03) * 5.0);',
  '    float seaLi = floor(seaL);',
  '    vec2 seaGp = vWaterWorld.xz * vec2(0.6, 1.0);',
  '    float seaT = waterTime * 0.35;',
  '    vec2 seaG0 = vec2(wNoise(seaGp * exp2(-seaLi) + seaT), wNoise(seaGp * exp2(-seaLi) - seaT + 7.7));',
  '    vec2 seaG1 = vec2(wNoise(seaGp * exp2(-seaLi - 1.0) + seaT), wNoise(seaGp * exp2(-seaLi - 1.0) - seaT + 7.7));',
  '    vec2 seaG = mix(seaG0, seaG1, seaL - seaLi) - 0.5;',
  '    vec3 seaN = normalize(vec3(seaG.x * 0.55, 1.0, seaG.y * 0.55) + vec3(waterNormalW.x, 0.0, waterNormalW.z) * 0.5);',
  '    seaSpark = pow(clamp(dot(seaN, waterH), 0.0, 1.0), 180.0) * 1.7;',
  // The wide path of light under a low sun, broken into glints by the same slopes.
  '    seaSpark += pow(clamp(dot(seaN, waterH), 0.0, 1.0), 26.0) * 0.16 * smoothstep(0.1, 0.42, length(seaG) * 1.6);',
  '    }',
  '    waterSpec = mix(waterSpec, seaSpark, seaW * smoothstep(0.008, 0.05, seaPx));',
  '    waterSpec *= 1.0 - 0.5 * seaW;',
  '    waterGlint *= 1.0 - seaW;',
  '  }',
].join('\n');

/**
 * Replaces `#include <fog_fragment>`. In clear weather the sea keeps its own colour through most of the
 * haze, so the horizon is a clear blue line under the pale sky; rain and fog weather melt it into the
 * colour the sky dome has at the horizon (fog colour + in-scattering). The last metres before the far
 * plane always blend, so the end of the sheet is never cut.
 */
export const SEA_FOG_GLSL = [
  '#if defined( USE_FOG ) && defined( FOG_EXP2 )',
  'vec3 seaLit = gl_FragColor.rgb;',
  '#endif',
  '#include <fog_fragment>',
  '#if defined( USE_FOG ) && defined( FOG_EXP2 )',
  '{',
  '  vec3 seaSky = mix(fogColor, ronnageFogScatter.rgb, clamp(fogSunAmount, 0.0, 1.0));',
  '  float seaClear = 1.0 - smoothstep(0.0009, 0.0024, fogDensity);',
  '  vec3 seaFar = mix(seaLit, fogTarget, fogFactor * mix(1.0, 0.42, seaClear));',
  `  seaFar = mix(seaFar, seaSky, smoothstep(${f(SEA_LOOK.horizonM[0])}, ${f(SEA_LOOK.horizonM[1])}, fogDist) * mix(1.0, 0.46, seaClear));`,
  `  seaFar = mix(seaFar, seaSky, smoothstep(${f(SEA_LOOK.endM[0])}, ${f(SEA_LOOK.endM[1])}, fogDist) * 0.7);`,
  '  gl_FragColor.rgb = mix(gl_FragColor.rgb, seaFar, seaW);',
  '}',
  '#endif',
].join('\n');
