/**
 * M6.3 look of the southern coast (docs/modules/client-render-world.md, "Pobřeží"): GLSL shared by the
 * world materials that only acts south of the old zone, so the old regions keep their pictures bit for
 * bit. Two gates: `SOUTH_CAMERA` (the view starts in the coast: distant mountains, rain on the water)
 * and `southAt` (the drawn point lies there: wet rock, river, foliage).
 */
import type { WebGLProgramParametersWithUniforms } from 'three';
import type { AtmosphereUniforms } from '../atmosphere';
import { glslFloat as f } from './shader-chunks';

/** The coast begins at the old southern edge; the camera gate opens over these metres (z). */
const CAMERA_Z: readonly [number, number] = [1012, 1050];
const POINT_Z: readonly [number, number] = [1014, 1034];
/** North of it (z, m) `southAt` is 0. */
export const SOUTH_FROM_Z = POINT_Z[0];

/** 0–1: how far the camera stands in the coast (fragment and vertex shaders). */
export const SOUTH_CAMERA = `smoothstep(${f(CAMERA_Z[0])}, ${f(CAMERA_Z[1])}, cameraPosition.z)`;
/** 0–1: whether the world z expression lies in the coast. */
export const southAt = (z: string): string =>
  `smoothstep(${f(POINT_Z[0])}, ${f(POINT_Z[1])}, ${z})`;

/** Largest haze share of a distant mountain: some of its own shading always stays. */
const MOUNTAIN_HAZE_MAX = 0.84;
/** The sky colour takes over between these distances from the camera (m). */
const SKY_FADE_M: readonly [number, number] = [650, 1150];

/** Extra haze on the ridges behind the town (share at 330 m). */
const RIDGE_HAZE = 0.13;

const SKY_FOG_GLSL = [
  '#if defined( USE_FOG ) && defined( FOG_EXP2 )',
  'vec3 southLit = gl_FragColor.rgb;',
  '#endif',
  '#include <fog_fragment>',
  '#if defined( USE_FOG ) && defined( FOG_EXP2 )',
  '{',
  `  float southView = ${SOUTH_CAMERA};`,
  '  if (southView > 0.0) {',
  // The sky dome's own gradient (`atmosphere/sky-dome.ts`) in the view direction, without clouds.
  '    vec3 southDir = (vFogWorldPosition - cameraPosition) / max(fogDist, 1e-3);',
  '    vec3 southSky = mix(uSouthHorizon, uSouthZenith, 1.0 - exp(-max(southDir.y, 0.0) * 5.5));',
  '    southSky = mix(mix(fogColor, ronnageFogScatter.rgb, clamp(fogSunAmount, 0.0, 1.0)), southSky, smoothstep(-0.012, 0.075, southDir.y));',
  `    vec3 southFar = mix(southLit, southSky, min(fogFactor, ${f(MOUNTAIN_HAZE_MAX)}));`,
  // The ridges right behind the town step back a little, so its roofs stand out: a pale grey of the
  // horizon, not the blue of the zenith.
  '    float southRidge = southView * smoothstep(110.0, 330.0, fogDist) * (1.0 - smoothstep(0.0009, 0.0024, fogDensity)) * (1.0 - smoothstep(0.2, 0.45, fogFactor));',
  '    vec3 southMist = mix(fogColor, vec3(dot(fogColor, vec3(0.2126, 0.7152, 0.0722))), 0.35);',
  `    gl_FragColor.rgb = mix(gl_FragColor.rgb, southMist, ${f(RIDGE_HAZE)} * southRidge);`,
  // Near ridges keep the haze of everything beside them (a full sky tint made them bright blue).
  `    southView *= smoothstep(${f(SKY_FADE_M[0])}, ${f(SKY_FADE_M[1])}, fogDist);`,
  '    gl_FragColor.rgb = mix(gl_FragColor.rgb, southFar, southView);',
  '  }',
  '}',
  '#endif',
].join('\n');

/**
 * Distant mountains fade into the sky behind them (its gradient at their elevation) instead of the one
 * flat fog colour, which drew them as paper cut-outs at sunset and as holes in the night sky. Call it
 * at the end of a Lambert material's `onBeforeCompile`; only cameras in the coast see a difference.
 */
export function fadeIntoSky(
  shader: WebGLProgramParametersWithUniforms,
  uniforms: AtmosphereUniforms,
): void {
  shader.uniforms.uSouthHorizon = uniforms.uSkyHorizon;
  shader.uniforms.uSouthZenith = uniforms.uSkyZenith;
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      '#include <common>\nuniform vec3 uSouthHorizon;\nuniform vec3 uSouthZenith;',
    )
    .replace('#include <fog_fragment>', SKY_FOG_GLSL);
}

const FOLIAGE_GLSL = [
  '#include <lights_fragment_end>',
  '#if defined( USE_FOG ) && defined( FOG_EXP2 )',
  '{',
  `  float leafK = ${southAt('vFogWorldPosition.z')};`,
  '  if (leafK > 0.0) {',
  '    vec3 leafA = max(diffuseColor.rgb, vec3(0.002));',
  '    float leafL = dot(leafA, vec3(0.2126, 0.7152, 0.0722));',
  // Pale lime leaves come down to the brightness of the others.
  '    float leafM = 0.25 * (1.0 - exp(-leafL / 0.21));',
  // Leaves only (bark is redder than green): the lime of the textures leans to a natural mid green.
  '    float leafG = smoothstep(-0.02, 0.1, (leafA.g - leafA.r) / leafA.g);',
  '    vec3 leafTone = mix(leafA, leafM * vec3(0.8, 1.12, 0.48), 0.8 * leafG);',
  '    leafTone = mix(leafTone, leafM * vec3(0.86, 1.0, 1.1), 0.72 * uSouthNight * leafG);',
  // Boulders: the clean pinkish beige of their texture becomes the weathered grey of the cliffs, with a
  // breath of moss on top (pale bark is brighter, brown bark far more saturated).
  '    float stoneS = (max(leafA.r, max(leafA.g, leafA.b)) - min(leafA.r, min(leafA.g, leafA.b))) / max(leafA.r, max(leafA.g, leafA.b));',
  '    float stoneK = (1.0 - smoothstep(0.34, 0.46, stoneS)) * smoothstep(0.05, 0.1, leafL) * (1.0 - smoothstep(0.42, 0.55, leafL)) * (1.0 - leafG);',
  '    float stoneTop = smoothstep(0.55, 0.9, (vec4(normal, 0.0) * viewMatrix).y);',
  '    vec3 stoneTone = leafL * mix(vec3(0.8, 0.76, 0.66), vec3(0.6, 0.72, 0.4), 0.3 * stoneTop);',
  '    leafTone = mix(leafTone, stoneTone, 0.85 * stoneK);',
  // M6.4: the bare trees of the salt flats are driftwood, bleached by sun and salt.
  '    float driftK = (1.0 - smoothstep(312.0, 340.0, vFogWorldPosition.x)) * smoothstep(1064.0, 1100.0, vFogWorldPosition.z) * (1.0 - leafG) * (1.0 - stoneK) * (1.0 - smoothstep(0.12, 0.3, leafL));',
  '    leafTone = mix(leafTone, vec3(0.33, 0.3, 0.255) * (0.6 + 2.2 * leafL), 0.9 * driftK);',
  '    vec3 leafRatio = leafTone / leafA;',
  '    float leafDay = 1.0 - uSouthNight;',
  // Softer light side, brighter shade: light scatters inside a crown.
  '    vec3 leafDirect = reflectedLight.directDiffuse * leafRatio * mix(0.5, 0.78, leafDay);',
  '    vec3 leafShade = reflectedLight.indirectDiffuse * leafRatio * (1.0 + 0.6 * leafDay);',
  '    leafShade += leafTone * uSouthSun * vec3(1.0, 0.98, 0.8) * 0.055 * leafDay;',
  '    reflectedLight.directDiffuse = mix(reflectedLight.directDiffuse, leafDirect, leafK);',
  '    reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse, leafShade, leafK);',
  '  }',
  '}',
  '#endif',
].join('\n');

/**
 * Crowns of the coast: a mid green in the shade instead of navy black, no hard yellow on the light side
 * and nothing that glows after dusk. Call it in the `onBeforeCompile` of a Lambert vegetation material.
 */
export function softenFoliage(
  shader: WebGLProgramParametersWithUniforms,
  uniforms: AtmosphereUniforms,
): void {
  shader.uniforms.uSouthNight = uniforms.uNightLights;
  shader.uniforms.uSouthSun = uniforms.uSunColor;
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      '#include <common>\nuniform float uSouthNight;\nuniform vec3 uSouthSun;',
    )
    .replace('#include <lights_fragment_end>', FOLIAGE_GLSL);
}

const PLAIN_NIGHT_GLSL = [
  '#if !( defined( USE_FOG ) && defined( FOG_EXP2 ) )',
  '{',
  `  float duskK = uSouthDusk * ${southAt('vSouthZ')};`,
  '  float duskG = clamp((diffuseColor.g - max(diffuseColor.r, diffuseColor.b) * 0.92) / max(diffuseColor.g, 0.01) * 4.0, 0.0, 1.0);',
  '  outgoingLight *= mix(vec3(1.0), vec3(0.3, 0.27, 0.46), duskK * duskG);',
  '}',
  '#endif',
  '#include <opaque_fragment>',
].join('\n');

/**
 * `low` has no fog chunk of its own: the green of the coast (crowns, meadows) darkens with the lamps of
 * the evening here, or the trees behind the town shine as at noon. Call it last in `onBeforeCompile` of a
 * Lambert material in world space; `z` is the vertex expression of the world z.
 */
export function darkenPlainGreen(
  shader: WebGLProgramParametersWithUniforms,
  uniforms: AtmosphereUniforms,
  z = 'position.z',
): void {
  shader.uniforms.uSouthDusk = uniforms.uNightLights;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying float vSouthZ;')
    .replace('#include <begin_vertex>', `#include <begin_vertex>\nvSouthZ = ${z};`);
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      '#include <common>\nvarying float vSouthZ;\nuniform float uSouthDusk;',
    )
    .replace('#include <opaque_fragment>', PLAIN_NIGHT_GLSL);
}

/**
 * Trees at least this far south (m) are leaf models or impostors of them on medium and high, never the
 * smooth far variants or the crown shells beside them (`scatter-layer.ts`).
 */
export const SOUTH_TREES_Z = 1016;
