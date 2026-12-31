/**
 * P1 (docs/milestones/T1.md §7.4, 1): how the water over the shoals looks. The sea material of the world (`water-world-material.ts`: waves, sky, fog,
 * night) with other vertices and another colour: the level is `low + (high − low) × share × rise`, below it stands water, above it a wet film with pools.
 * `low` gets a plain sheet without film and foam.
 */
import {
  MeshLambertMaterial,
  Vector2,
  type IUniform,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import type { AtmosphereUniforms } from '../atmosphere';
import { renderCatalog } from '../assets/catalog';
import { defaultEnvironment } from '../lighting';
import { glslFloat as f, glslVec3 } from '../world/shader-chunks';
import { SHORE_GLSL, shoreUniforms, type ShoreUniforms } from './shore-field';
import { createWorldWaterMaterial, DEFAULT_WATER_DETAIL } from '../world/water-world-material';

/** One set for both materials: what the tide changes. */
export interface TideUniforms extends ShoreUniforms {
  /** Level at low and at high water (m). */
  readonly uTideSea: IUniform<Vector2>;
  /** `TideNow.share`. */
  readonly uTideShare: IUniform<number>;
  /** 1 = the gullies run home, -1 = out to sea, between them they turn. */
  readonly uTideRun: IUniform<number>;
}
export const tideUniforms = (): TideUniforms => ({
  ...shoreUniforms(),
  uTideSea: { value: new Vector2(-1, -1) },
  uTideShare: { value: 0 },
  uTideRun: { value: 0 },
});

/** Metres and shares of the look (docs/milestones/T1.md §7.4). */
export const LOOK = {
  /** The sheet over dry ground: more than the drawn ground is uneven between two vertices (4 to 5 cm to both sides), or bare sand looks through. */
  liftM: 0.11,
  /**
   * On a pier, which is higher than this and stands so far over the ground around, it lies under every sea (`quayLowM`), so between the pier and the
   * deep it is as low as the water: it would else rise to the planks and fill the boat that lies there.
   */
  quayM: -0.4,
  quayLowM: -2,
  quayEdgeM: [-0.75, -0.55],
  /** … and no film beside it: shares of `ShoreField` between which it goes. */
  quayDry: [0.05, 0.5],
  shallow: [0.13, 0.41, 0.39],
  deep: [0.045, 0.27, 0.32],
  colourM: [0.08, 0.75],
  alpha: [0.46, 0.93],
  alphaM: [0.03, 0.6],
  night: 0.62,
  sand: [0.2, 0.155, 0.1],
  pool: [0.1, 0.13, 0.12],
  filmAlpha: [0.42, 0.66],
  /** So much of the sky a pool gives back whatever the angle, and the most the water over the shoals does: a pale sky made it sand. */
  poolMirror: 0.34,
  mirrorMost: [0.2, 0.5],
  /** Strength of the glitter of sun and moon by day and by night; its flecks are smaller than those of the open sea. */
  glitter: [0.7, 0.4],
  /** … and where hardly any of the tide arrives any more: between these shares of the rise, up to so much further out. */
  frayedRise: [0.0, 0.12],
  frayBy: 0.3,
  /** The film ends between these heights of the ground, pools between those. */
  filmM: [-0.36, -0.12],
  poolM: [-0.62, -0.46],
  /** Water so deep (m) has foam, and never further from the edge than that (m): on a gentle shore the depth alone would be a band of three metres. */
  foamM: 0.055,
  foamWideM: 0.9,
  foamFromM: [-0.99, -0.9],
  /** The shoals are flat: a few centimetres of water stand on hectares. Foam belongs where the ground rises out of it (slope), elsewhere stays this share by day and by night. */
  foamSlope: [0.01, 0.028],
  foamFlat: [0.35, 0.05],
  /** … and none on a wall, where its edge is a hair drawn with a ruler (the bed under the pier). */
  foamWall: [0.32, 0.46],
  /** Ground that stands so much over the ground around it is the back of a ridge (a shore lies lower than what is around it), and so much the smoothing took from it. */
  ridgeM: [-0.12, -0.04],
  /** Higher than that it is no ridge but the edge of a harbour or a pool, and the smoothed ground would be under water. */
  edgeM: [-0.36, -0.26],
  ridgeLiftM: 0.12,
  /** … and foam only where the ground around is no lower: along a shore, not on both sides of a ridge that floods. */
  foamShoreM: [-0.04, 0.03],
  glow: [0.02, 0.85, 0.8],
  /** The sheet gives way to the ordinary sea between these heights of the ground. */
  seaM: [-2.3, -1.3],
  plain: 0x4f9a96,
  plainNight: 0.27,
} as const;

/** Where the sheet lies under every sea (the same rule as in the shader). */
export const isQuay = (height: number, around: number): boolean =>
  height > LOOK.quayM && around - height < LOOK.quayEdgeM[1];

const step = ([a, b]: readonly [number, number], x: string): string =>
  `smoothstep(${f(a)}, ${f(b)}, ${x})`;
const rgb = ([r, g, b]: readonly [number, number, number]): string => glslVec3(r, g, b);
/** 1 where the sheet is drawn at all. */
const SHOWN = `max(${step(LOOK.seaM, 'vTide.x')}, clamp(vTide.w, 0.0, 1.0)) * smoothstep(0.0, 0.12, vTide.z)`;

const VERTEX_HEAD = `
attribute vec4 aTide;
uniform vec2 uTideSea;
uniform float uTideShare;
// ground, level, rise, pool
varying vec4 vTide;`;
const VERTEX_BODY = `
float tideLevel = mix(uTideSea.x, uTideSea.y, uTideShare * aTide.y);
vTide = vec4(aTide.x, tideLevel, aTide.y, aTide.z);
float quayTop = ${f(LOOK.quayLowM)} + 9.0 * ${step(LOOK.quayEdgeM, 'aTide.w - aTide.x')};
transformed.y = max(tideLevel, (aTide.x > ${f(LOOK.quayM)} ? min(aTide.x, quayTop) : aTide.x) + ${f(LOOK.liftM)});`;

/** The noise that frays the edges (0–1), and so far it moves the edge of the water, the foam on it and the end of the film (m, to both sides). */
const FRAY_M = { water: 0.015, foam: 0.025, film: 0.05 } as const;
/** The middle of the foam lies so far over the waterline (m). */
const FOAM_AT_M = 0.02;

/** Where the water ends; before everything else, because most of the sheet lies over dry sand for half of the time and nothing of it is seen there. */
const SHORE = `
// A narrow ridge between vertices 4 m apart is a row of diamonds. There the water closes over the smoothed ground instead, without foam along their edges.
vec4 tideShore = tideShoreAt(vWaterWorld.xz);
// Beside a pier the sheet does not climb over the ground, so its water has to end where that really comes out.
tideShore.x = mix(tideShore.x, max(tideShore.x, vTide.x), clamp(tideShore.w, 0.0, 1.0));
float tideAround = tideShore.z - tideShore.x;
float tideRidge = (1.0 - ${step(LOOK.ridgeM, 'tideAround')}) * ${step(LOOK.edgeM, 'tideAround')};
float tideD = vTide.y - mix(tideShore.x, tideShore.z + ${f(LOOK.ridgeLiftM)}, tideRidge);
float tideShown = ${SHOWN};
if (tideShown <= 0.0 || (tideD < ${f(FOAM_AT_M - FRAY_M.foam - LOOK.foamM)} && tideShore.x > ${f(LOOK.filmM[1] + FRAY_M.film)})) discard;
#include <color_fragment>`;

const COLOUR = `
float tideN = wNoise(vWaterWorld.xz / 1.7) * 0.6 + wNoise(vWaterWorld.xz / 5.3 + 4.0) * 0.4;
float tideWet = smoothstep(0.0, 0.03, tideD + ${f(2 * FRAY_M.water)} * (tideN - 0.5));
vec3 tideWater = mix(${rgb(LOOK.shallow)}, ${rgb(LOOK.deep)}, ${step(LOOK.colourM, 'mix(tideD, vTide.y - tideShore.z, 0.75)')});
tideWater *= 1.0 - ${f(LOOK.night)} * wNightLights;
float tideA = mix(${f(LOOK.alpha[0])}, ${f(LOOK.alpha[1])}, ${step(LOOK.alphaM, 'tideD')});
// Sand that dries: a dark film, ripples with water between them, and pools that keep the sky. Under the water nobody sees any of it.
float tideBand = 0.0;
float tidePool = 0.0;
if (tideWet < 1.0) {
  tideBand = 1.0 - ${step(LOOK.filmM, `tideShore.x + ${f(2 * FRAY_M.film)} * (tideN - 0.5)`)};
  // Where the tide runs out along the beach of Kotvín the rise fades with one line of the map, so the wet sand has to fray there.
  if (vTide.z < ${f(LOOK.frayedRise[1] + LOOK.frayBy)}) tideBand *= ${step(LOOK.frayedRise, `vTide.z - ${f(LOOK.frayBy)} * wNoiseSlow(vWaterWorld.xz / 13.0 + 7.0)`)};
  // Beside a pier the sheet dives under the ground, and a film would end there along a ruler.
  tideBand *= 1.0 - ${step(LOOK.quayDry, 'tideShore.w')};
  if (tideShore.x < ${f(LOOK.poolM[1])}) {
    tidePool = smoothstep(0.56, 0.66, wNoiseSlow(vWaterWorld.xz / vec2(11.0, 6.0) + 2.0) * 0.72 + 0.28 * tideN);
    float tideRipple = smoothstep(0.42, 0.6, wNoiseSlow(vWaterWorld.xz / 15.0));
    if (tideRipple > 0.0) {
      float tideComb = 0.5 + 0.5 * sin((vWaterWorld.x * 0.55 + vWaterWorld.z + 5.0 * wNoiseSlow(vWaterWorld.xz / 9.0)) * 5.2);
      tideRipple *= smoothstep(0.55, 0.9, mix(tideComb, 0.5, smoothstep(0.12, 0.45, seaPx)));
    }
    tidePool = max(tidePool, 0.55 * tideRipple) * (1.0 - ${step(LOOK.poolM, 'tideShore.x')});
  }
}
vec3 tideFilm = mix(${rgb(LOOK.sand)}, ${rgb(LOOK.pool)}, tidePool) * (1.0 - ${f(LOOK.night)} * wNightLights);
waterColor = mix(tideFilm, tideWater, tideWet);
waterAlpha = mix(tideBand * mix(${f(LOOK.filmAlpha[0])}, ${f(LOOK.filmAlpha[1])}, tidePool), tideA, tideWet);
// The edge of the water: lace that the noise tears.
float tideFoam = 1.0 - smoothstep(0.0, clamp(tideShore.y * ${f(LOOK.foamWideM)}, 0.004, ${f(LOOK.foamM)}), abs(tideD - ${f(FOAM_AT_M)} + ${f(2 * FRAY_M.foam)} * (tideN - 0.5)));
if (tideFoam > 0.0) {
  tideFoam *= smoothstep(0.3, 0.62, wNoise(vWaterWorld.xz * 0.9 + waterT * 0.05)) * ${step(LOOK.foamFromM, 'vTide.y')};
  tideFoam *= mix(mix(${f(LOOK.foamFlat[0])}, ${f(LOOK.foamFlat[1])}, wNightLights), 1.0, ${step(LOOK.foamSlope, 'tideShore.y')}) * (1.0 - ${step(LOOK.foamWall, 'tideShore.y')}) * ${step(LOOK.foamShoreM, 'tideAround')};
}
waterColor = mix(waterColor, uWaterFoam * 0.9 * (1.0 - ${f(LOOK.night)} * wNightLights), tideFoam * 0.85);
waterAlpha = max(waterAlpha, tideFoam * 0.85);
float tideMirror = max(tideWet, tidePool);
// The sun glitters on water; a film on sand has no waves to do it.
float tideGlitter = tideWet * smoothstep(0.02, 0.2, tideD);
waterMirrors = tideMirror > 0.0;
waterGlitters = tideGlitter > 0.0;
diffuseColor.rgb *= waterColor;`;

/** `source` with `from` replaced once; the material above changed when it is not there. */
export function swap(source: string, from: string, to: string): string {
  if (!source.includes(from)) throw new Error(`the water shader has no "${from.slice(0, 60)}"`);
  return source.replace(from, () => to);
}

function moveVertices(shader: WebGLProgramParametersWithUniforms, tide: TideUniforms): void {
  Object.assign(shader.uniforms, tide);
  shader.vertexShader = swap(
    shader.vertexShader,
    '#include <common>',
    `#include <common>${VERTEX_HEAD}`,
  );
}

export interface SheetMaterial {
  readonly material: MeshLambertMaterial;
  /** Seconds of the waves. */
  setTime(seconds: number): void;
  dispose(): void;
}

/** It lies over the sand and over the ordinary sea. */
const OVER = { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 } as const;

/** `medium` and `high`; `lite` as in the sea around. */
export function createSheetMaterial(
  air: AtmosphereUniforms,
  tide: TideUniforms,
  lite: boolean,
): SheetMaterial {
  const water = createWorldWaterMaterial(
    defaultEnvironment()?.water_detail ?? DEFAULT_WATER_DETAIL,
    {
      ...{ uniforms: air, lite, sea: true },
      flowMps: renderCatalog()?.visuals.world.water.flow_mps ?? 0.12,
    },
  );
  const { material } = water;
  const base = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey();
  material.name = 'tide:sheet';
  Object.assign(material, OVER);
  material.customProgramCacheKey = () => `${key}:tide`;
  material.onBeforeCompile = (shader, renderer) => {
    base(shader, renderer);
    moveVertices(shader, tide);
    shader.vertexShader = swap(
      shader.vertexShader,
      'vWaterWorld = position;',
      `${VERTEX_BODY}\nvWaterWorld = transformed;`,
    );
    let code = shader.fragmentShader;
    code = swap(
      code,
      '#include <common>',
      '#include <common>\nvarying vec4 vTide;\nuniform float uTideRun;' + SHORE_GLSL,
    );
    code = swap(
      code,
      'vWaterFlow.xy * uWaterFlowScale',
      'vWaterFlow.xy * uWaterFlowScale * uTideRun',
    );
    code = swap(code, '#include <color_fragment>', SHORE);
    code = swap(code, 'diffuseColor.rgb *= waterColor;', COLOUR);
    code = swap(
      code,
      'float waterEdge = smoothstep(-0.015, 0.01, waterShore);',
      'float waterEdge = tideMirror * tideShown;',
    );
    code = swap(
      code,
      'diffuseColor.a *= waterAlpha * waterEdge;',
      'diffuseColor.a *= waterAlpha * tideShown;',
    );
    code = swap(
      code,
      'totalEmissiveRadiance += waterSkyColor * waterFresnel * 0.95;',
      `totalEmissiveRadiance += waterSkyColor * max(min(waterFresnel, mix(${f(LOOK.mirrorMost[0])}, ${f(LOOK.mirrorMost[1])}, smoothstep(0.05, 0.6, tideD))) * tideWet, ${f(LOOK.poolMirror)} * tidePool * (1.0 - tideWet)) * 0.95;`,
    );
    code = swap(
      code,
      'if (waterMirrors) {',
      `totalEmissiveRadiance += ${rgb(LOOK.glow)} * tideFoam * wNightLights * 1.3;\nif (waterMirrors) {`,
    );
    code = swap(
      code,
      '(waterSpec + waterGlint) * waterCloud',
      `(waterSpec * waterSpec / (0.6 + waterSpec) + waterGlint) * tideGlitter * mix(${f(LOOK.glitter[0])}, ${f(LOOK.glitter[1])}, wNightLights) * waterCloud`,
    );
    shader.fragmentShader = code;
  };
  return water;
}

/** `low`: water where there is water, nothing else. */
export function createPlainSheetMaterial(
  air: AtmosphereUniforms,
  tide: TideUniforms,
): SheetMaterial {
  const material = new MeshLambertMaterial({
    color: LOOK.plain,
    transparent: true,
    depthWrite: false,
    ...OVER,
  });
  material.name = 'tide:sheet_plain';
  material.customProgramCacheKey = () => 'tide-sheet:plain';
  material.onBeforeCompile = (shader) => {
    moveVertices(shader, tide);
    shader.uniforms.uTideNight = air.uNightLights;
    shader.vertexShader = swap(
      shader.vertexShader,
      '#include <common>',
      '#include <common>\nvarying vec2 vTideXz;',
    );
    shader.vertexShader = swap(
      shader.vertexShader,
      '#include <begin_vertex>',
      `#include <begin_vertex>${VERTEX_BODY}\nvTideXz = position.xz;`,
    );
    let code = shader.fragmentShader;
    code = swap(
      code,
      '#include <common>',
      `#include <common>\nvarying vec4 vTide;\nvarying vec2 vTideXz;\nuniform float uTideNight;${SHORE_GLSL}`,
    );
    code = swap(
      code,
      '#include <color_fragment>',
      `#include <color_fragment>
float tideD = vTide.y - tideShoreAt(vTideXz).x;
if (tideD <= 0.0) discard;
diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.55, 0.78, 0.86), ${step(LOOK.colourM, 'tideD')});
diffuseColor.a *= mix(0.5, 0.92, ${step(LOOK.alphaM, 'tideD')}) * smoothstep(0.0, 0.03, tideD) * ${SHOWN};`,
    );
    code = swap(
      code,
      '#include <opaque_fragment>',
      `outgoingLight *= mix(1.0, ${f(LOOK.plainNight)}, uTideNight);\n#include <opaque_fragment>`,
    );
    shader.fragmentShader = code;
  };
  return { material, setTime: () => undefined, dispose: () => material.dispose() };
}
