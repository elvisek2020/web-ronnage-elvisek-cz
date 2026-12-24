/**
 * M6.3 ground of the southern coast in the near tile shader (docs/modules/client-render-world.md,
 * "Pobřeží"): swathes of tall grass and flowers on the meadows, a band of gravel and mud along every
 * bank, moss and wet stone around Stříbrný pád. Everything is multiplied by `southAt`, so the old zone
 * keeps its pictures. `meadowAt` is the same field in TypeScript: the tufts of `meadow-patches.ts` and
 * the clusters of the ground cover stand where the ground is painted for them. Pure (tested).
 */
import { propSize } from '../props';
import type { MapProp } from '@ronnage/content-schema';
import { glslFloat as f, zoomNoiseGlsl } from './shader-chunks';
import { SOUTH_TREES_Z, southAt } from './south-look';

/** A fall of the coast: the rock around it is wet (m). */
export interface WetFall {
  readonly x: number;
  readonly z: number;
  readonly width: number;
}

export const wetFallsOf = (props: readonly MapProp[]): WetFall[] =>
  props
    .filter((prop) => prop.model === 'waterfall' && prop.z >= SOUTH_TREES_Z)
    .map((prop) => ({ x: prop.x, z: prop.z, width: propSize(prop).width }));

const fract = (value: number): number => value - Math.floor(value);

/** `wHash` of `shader-chunks.ts` (double precision: equal to the GPU within about one percent). */
function shaderHash(px: number, pz: number): number {
  let a = fract(px * 0.1031);
  let b = fract(pz * 0.1031);
  let c = a;
  const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
  a += d;
  b += d;
  c += d;
  return fract((a + b) * c);
}

/** `wNoise` of `shader-chunks.ts`. */
export function shaderNoise(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const north = shaderHash(ix, iz) * (1 - ux) + shaderHash(ix + 1, iz) * ux;
  const south = shaderHash(ix, iz + 1) * (1 - ux) + shaderHash(ix + 1, iz + 1) * ux;
  return north * (1 - uz) + south * uz;
}

/** Lattices of the meadow (m) and the band of its noise where a swathe begins. */
const SWATHE_M = 17;
const RAGGED_M = 6.3;
const SWATHE_BAND: readonly [number, number] = [0.5, 0.63];
/** Swathes with flowers: a coarser noise above this band; its value picks their colour. */
const FLOWER_M = 23;
const FLOWER_BAND: readonly [number, number] = [0.5, 0.6];

export interface MeadowSample {
  /** 0 = short pasture … 1 = heart of a swathe of tall grass. */
  readonly tall: number;
  /** 0–1 share of flowers among it. */
  readonly flowers: number;
  /** 0–1, constant over a few swathes: the colour of the flowers. */
  readonly hue: number;
}

const band = (value: number, [from, to]: readonly [number, number]): number => {
  const t = Math.min(Math.max((value - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
};

/** The meadow at a world point (the field the shader paints). Pure. */
export function meadowAt(x: number, z: number): MeadowSample {
  const swathe =
    shaderNoise(x / SWATHE_M + 2.3, z / SWATHE_M + 2.3) * 0.55 +
    shaderNoise(x / RAGGED_M + 8.1, z / RAGGED_M + 8.1) * 0.45;
  return {
    tall: band(swathe, SWATHE_BAND),
    flowers: band(shaderNoise(x / FLOWER_M + 41.7, z / FLOWER_M + 41.7), FLOWER_BAND),
    hue: shaderNoise(x / 61 + 13.9, z / 61 + 13.9),
  };
}

/** Flower colours (linear) of the ground flecks and the tufts: white, yellow, red, blue. */
export const MEADOW_FLOWERS: ReadonlyArray<readonly [number, number, number]> = [
  [0.86, 0.84, 0.74],
  [0.86, 0.6, 0.08],
  [0.72, 0.1, 0.06],
  [0.24, 0.3, 0.8],
];
/** Colour index of a hue value. */
export const flowerOf = (hue: number): number =>
  hue < 0.38 ? 0 : hue < 0.5 ? 1 : hue < 0.62 ? 2 : 3;

const vec = ([r, g, b]: readonly [number, number, number]) => `vec3(${f(r)}, ${f(g)}, ${f(b)})`;

/**
 * Meadow and banks: changes `terrainAlbedo` (needs `terrainWp`, `terrainPx`, `terrainFray`,
 * `terrainGreen`, `vTerrainWorld`), declares `terrainCoast` and `terrainBank`.
 */
export function coastGroundGlsl(paved: boolean): string {
  const noise = (scale: number, offset: number) => `wNoise(terrainWp / ${f(scale)} + ${f(offset)})`;
  return [
    `float terrainCoast = ${southAt('terrainWp.y')};`,
    'float terrainBank = 0.0;',
    // M6.4: the meadows are where the map says so, the banks and the rock everywhere on the coast.
    'if (vRegion.z > 0.0 || terrainCoast > 0.0) {',
    '  float meadowK = terrainGreen * vRegion.z;',
    '  if (meadowK > 0.02) {',
    // Metres per pixel from the distance: the derivatives jump from triangle to triangle.
    '    vec3 meadowV = cameraPosition - vTerrainWorld;',
    '    float meadowD0 = max(length(meadowV), 0.1);',
    '    float meadowPx = meadowD0 * 0.00078 / max(meadowV.y / meadowD0, 0.22);',
    '    float meadowL = log2(max(meadowPx, 0.004) * 9.0);',
    '    float meadowLi = floor(meadowL);',
    '    float meadowLf = meadowL - meadowLi;',
    '    vec2 meadowQ = terrainWp * vec2(0.6, 1.0);',
    `    float meadowTuft = ${zoomNoiseGlsl('meadowQ', 'meadowLi', 'meadowLf')};`,
    `    float meadowS = ${noise(SWATHE_M, 2.3)} * 0.55 + ${noise(RAGGED_M, 8.1)} * 0.45;`,
    `    float meadowTall = smoothstep(${f(SWATHE_BAND[0])}, ${f(SWATHE_BAND[1])}, meadowS);`,
    // Crisp clumps in the middle distance, where the texture has faded to felt.
    '    float meadowClump = smoothstep(0.3, 0.72, meadowTuft);',
    '    terrainAlbedo *= 1.0 + (meadowClump - 0.5) * mix(0.24, 0.5, meadowTall) * meadowK * smoothstep(0.012, 0.045, meadowPx);',
    // Tall grass: deeper green with straw seed heads on its rim.
    '    terrainAlbedo = mix(terrainAlbedo, terrainAlbedo * vec3(0.7, 0.82, 0.62), meadowTall * meadowK * 0.8);',
    `    float meadowStraw = (1.0 - abs(meadowTall * 2.0 - 1.0)) * smoothstep(0.45, 0.7, ${noise(9.7, 21.3)});`,
    '    terrainAlbedo = mix(terrainAlbedo, vec3(0.36, 0.3, 0.1) * (0.7 + 0.6 * meadowClump), meadowStraw * meadowK * 0.45);',
    // Flowers: flecks whose size follows the pixel, in the swathes only.
    `    float meadowF = smoothstep(${f(FLOWER_BAND[0])}, ${f(FLOWER_BAND[1])}, ${noise(FLOWER_M, 41.7)}) * smoothstep(0.25, 0.8, meadowTall);`,
    '    if (meadowF * meadowK > 0.02) {',
    `      float meadowH = ${noise(61, 13.9)};`,
    `      vec3 meadowC = meadowH < 0.38 ? ${vec(MEADOW_FLOWERS[0]!)} : meadowH < 0.5 ? ${vec(MEADOW_FLOWERS[1]!)} : meadowH < 0.62 ? ${vec(MEADOW_FLOWERS[2]!)} : ${vec(MEADOW_FLOWERS[3]!)};`,
    '      vec2 meadowP = terrainWp * exp2(-meadowLi) * 7.0;',
    '      float meadowD = mix(step(0.86, wHash(floor(meadowP) + 3.0)), step(0.86, wHash(floor(meadowP * 0.5) + 3.0)), meadowLf);',
    '      terrainAlbedo = mix(terrainAlbedo, meadowC, meadowD * meadowF * meadowK * 0.6 * smoothstep(0.03, 0.07, meadowPx) * (1.0 - 0.6 * smoothstep(0.12, 0.4, meadowPx)));',
    '    }',
    '  }',
    // Banks: gravel and mud up to three metres from the water, ragged on the side of the meadow.
    '  if (vMisc.z > 0.05) {',
    `    float bankN = ${noise(1.3, 5.1)} * 0.6 + terrainFray * 0.4;`,
    `    terrainBank = terrainCoast * (1.0 - vMisc.w) * smoothstep(0.2, 0.48, vMisc.z + (bankN - 0.5) * 0.5)${paved ? ' * (1.0 - terrainPave)' : ''};`,
    // At the sea: wet sand on the beach, and a rock stays a rock.
    '    float bankSea = 1.0 - smoothstep(-0.7, 0.1, vTerrainWorld.y);',
    '    terrainBank *= 1.0 - bankSea * (1.0 - smoothstep(0.78, 0.92, terrainN.y));',
    // M6.4: the dykes of the salt pans are salt, not the bank of a river.
    '    terrainBank *= 1.0 - smoothstep(0.4, 0.56, vColor.b);',
    `    vec3 bankC = mix(vec3(0.2, 0.145, 0.088), vec3(0.46, 0.385, 0.26), smoothstep(0.3, 0.62, ${noise(4.7, 31.4)}));`,
    '    bankC = mix(bankC, vec3(0.5, 0.41, 0.25), bankSea);',
    '    bankC *= 0.82 + 0.36 * bankN;',
    '    float bankPx = (1.0 - smoothstep(0.03, 0.1, terrainPx)) * (1.0 - 0.75 * bankSea);',
    '    if (bankPx > 0.01) {',
    '      for (int i = 0; i < 2; i++) {',
    '        vec2 bankG = terrainWp / (i == 0 ? 0.44 : 0.19) + float(i) * 7.3;',
    '        vec2 bankCell = floor(bankG);',
    '        float bankH = wHash(bankCell + 1.7);',
    '        vec2 bankO = fract(bankG) - 0.5 - 0.42 * (vec2(bankH, wHash(bankCell + 9.2)) - 0.5);',
    '        float bankR = 0.17 + 0.2 * wHash(bankCell + 4.4);',
    '        float bankD = length(bankO * vec2(1.0, 0.78 + 0.5 * bankH));',
    '        float bankS = (1.0 - smoothstep(bankR * 0.8, bankR, bankD)) * step(0.5, bankH) * bankPx * 0.8;',
    '        float bankLit = 0.75 + 0.5 * clamp(0.5 - bankO.y / bankR * 0.5, 0.0, 1.0);',
    '        bankC *= 1.0 - 0.22 * bankPx * (1.0 - smoothstep(bankR, bankR * 1.4, bankD)) * step(0.5, bankH);',
    '        bankC = mix(bankC, mix(vec3(0.24, 0.22, 0.2), vec3(0.42, 0.38, 0.32), bankH) * bankLit, bankS);',
    '      }',
    '    }',
    '    terrainAlbedo = mix(terrainAlbedo, bankC, terrainBank);',
    '  }',
    '}',
  ].join('\n');
}

/**
 * Beds of the coast rock (fragment function, needs `WORLD_NOISE_GLSL`): broad ledges that dip and break
 * off, pale on their lip and dark under it, and scree of broken stone where a face runs out. Factor on the
 * albedo; `px` = metres per pixel.
 */
export const COAST_BEDS_GLSL = `
float coastBeds(vec3 p, vec3 n, float px) {
  // Few beds, each of its own thickness, tilted by several metres over a face.
  float y = p.y + 22.0 * (wNoise(p.xz / 74.0 + 2.0) - 0.5) + 4.0 * (wNoise(p.xz / 17.0) - 0.5);
  float bed = y / 15.0 + 0.45 * wNoise(vec2(y / 23.0, 4.0));
  float cell = floor(bed);
  float at = bed - cell;
  // A ledge runs for some tens of metres and breaks off.
  float on = smoothstep(0.46, 0.66, wNoise(vec2((p.x + p.z) / 34.0, cell * 3.7)));
  float steep = 1.0 - smoothstep(0.62, 0.84, n.y);
  float lip = smoothstep(0.7, 0.92, at) * (1.0 - smoothstep(0.95, 1.0, at));
  float under = 1.0 - smoothstep(0.0, 0.34, at + 0.16 * (wNoise(p.xz / 5.0) - 0.5));
  float tone = 0.84 + 0.26 * wHash(vec2(cell, 5.0));
  float beds = mix(1.0, tone, steep) * mix(1.0, (1.0 + 0.2 * lip) * (1.0 - 0.34 * under), on * steep);
  float foot = smoothstep(0.5, 0.68, n.y) * (1.0 - smoothstep(0.8, 0.9, n.y)) * (1.0 - smoothstep(14.0, 34.0, p.y));
  float stones = mix(wNoise(p.xz * 1.7) * 0.6 + wNoise(p.xz * 4.3) * 0.4, 0.5, smoothstep(0.25, 0.9, px));
  return beds * mix(1.0, 0.72 + 0.62 * stones, foot * 0.9);
}
`;

/** Rock of the coast after the slope rock: moss on its ledges, wet dark stone around the falls. */
export function coastRockGlsl(falls: readonly WetFall[]): string {
  const beds =
    'if (terrainCoast > 0.0 && terrainRock > 0.05) terrainAlbedo *= mix(1.0, coastBeds(vTerrainWorld, terrainN, terrainWorldPx), terrainCoast * terrainRock);';
  if (falls.length === 0) return beds;
  const lines = [
    beds,
    'if (terrainCoast > 0.0 && terrainRock > 0.05) {',
    '  float rockWetK = 0.0;',
    '  float rockNear = 0.0;',
  ];
  for (const { x, z, width } of falls) {
    lines.push(
      `  { float fallD = length((terrainWp - vec2(${f(x)}, ${f(z)})) * vec2(1.0, 0.8)); rockWetK = max(rockWetK, 1.0 - smoothstep(${f(width * 0.55)}, ${f(width * 1.25)}, fallD + 3.0 * (wNoise(vTerrainWorld.xy / 2.3) - 0.5))); rockNear = max(rockNear, 1.0 - smoothstep(${f(width * 3)}, ${f(width * 6)}, fallD)); }`,
    );
  }
  lines.push(
    // Moss and ferns hang in dark blots, most of them where the face leans back.
    '  vec2 mossP = vec2(vTerrainWorld.x + vTerrainWorld.z * 0.6, vTerrainWorld.y * 1.5);',
    '  float mossN = wNoise(mossP / 4.1 + 2.0) * 0.5 + wNoise(mossP / 1.3 + 6.0) * 0.32 + wNoise(mossP / 0.42) * 0.18;',
    '  float mossK = smoothstep(0.5, 0.64, mossN + 0.34 * (terrainN.y - 0.35));',
    '  terrainAlbedo = mix(terrainAlbedo, vec3(0.075, 0.115, 0.036) * (0.65 + 0.7 * terrainLedgeNoise), mossK * rockNear * terrainRock * 0.72);',
    '  terrainAlbedo *= mix(vec3(1.0), vec3(0.42, 0.46, 0.5), rockWetK * terrainRock);',
    '}',
  );
  return lines.join('\n');
}
