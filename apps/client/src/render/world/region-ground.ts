/**
 * M6.4 (docs/milestones/M6.4.md §6, §7, docs/modules/client-render-world.md, "Pobřeží"): the ground and the rock of
 * the two regions beside Kotvín.
 *
 * - **Slaniska** (`salt_flats`): bleached mud and sand, rills that drain the flats and shine like the sky, marks of
 *   the ripples, a white bloom of salt where they dry, a crust of polygons on `salt` ground, pale limestone.
 * - **Vraní útesy** (`crow_cliffs`): basalt. Flat `rock` ground is a pavement of the heads of columns, steep rock
 *   shows the columns themselves; the grass is dry and cool from the wind.
 *
 * Two halves: `regionShare` and `REGION_COLORS` give every vertex the colours of its region (near tiles, far mesh and
 * `low` alike, from the biome grid of the map), and the GLSL below draws the detail on the textured presets. Pure (tested).
 */
import type { Biome, GroundType, MapProp } from '@ronnage/content-schema';
import { propSize } from '../props';
import { glslFloat as f } from './shader-chunks';
import { southAt } from './south-look';

/** Ground colours (sRGB) that differ from `GROUND_COLORS` in a region. */
export const REGION_COLORS: Readonly<
  Record<'flats' | 'cliffs', Partial<Readonly<Record<GroundType, number>>>>
> = {
  flats: {
    grass: 0x84924f,
    forest: 0x79874b,
    dirt: 0xb6a27c,
    // Wet silt, grey rather than chocolate: beside the sand it is a shade, not a hole.
    mud: 0x8e7c61,
    sand: 0xcdbd97,
    salt: 0xd9dcdd,
    rock: 0x9f9a8c,
    // The bed of a shallow creek is pale silt.
    water: 0x9d9a88,
  },
  cliffs: {
    grass: 0x70903f,
    forest: 0x5f7a40,
    // Basalt: blue-grey, dark, never black.
    rock: 0x666c73,
    // Dry grass between the heather; the shader adds the sprigs.
    heath: 0x76705a,
    dirt: 0x9a8769,
  },
};

const REGION_OF: Partial<Readonly<Record<Biome, 'flats' | 'cliffs'>>> = {
  salt_flats: 'flats',
  crow_cliffs: 'cliffs',
};
/** The colours of a region come in over this many metres on both sides of its border. */
const BLEND_M = 14;
const TAPS: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [BLEND_M, 0],
  [-BLEND_M, 0],
  [0, BLEND_M],
  [0, -BLEND_M],
  [BLEND_M * 0.6, BLEND_M * 0.6],
  [-BLEND_M * 0.6, BLEND_M * 0.6],
  [BLEND_M * 0.6, -BLEND_M * 0.6],
  [-BLEND_M * 0.6, -BLEND_M * 0.6],
];
/** North of this line (m) there is no region of the coast: the old land is not even asked. */
export const REGIONS_FROM_Z = 912;

export interface RegionShare {
  /** 0–1 share of Slaniska and of Vraní útesy at a point (their sum is at most 1). */
  flats: number;
  cliffs: number;
  /** Share of the whole coast, the meadows of Kotvín included (their swathes and tones). */
  coast: number;
}

/** Writes how much a world point belongs to each region, softly over its border, into `out`. Pure. */
export function regionShare(
  biomeAt: (x: number, z: number) => Biome,
  x: number,
  z: number,
  out: RegionShare,
): RegionShare {
  out.flats = 0;
  out.cliffs = 0;
  out.coast = 0;
  if (z < REGIONS_FROM_Z) return out;
  for (const [dx, dz] of TAPS) {
    const biome = biomeAt(x + dx, z + dz);
    const region = REGION_OF[biome];
    if (region) out[region] += 1 / TAPS.length;
    if (region || biome === 'harbor_vale') out.coast += 1 / TAPS.length;
  }
  return out;
}

/** Where Bouřný tur stands on his cape (area `crow_boss` of the map): lightning has burnt the ground there (m). */
export const STORM_GROUND = { x: 968, z: 1472, radius: 17 } as const;

/** The salt works: the pans with the dykes round them (m). */
export interface SaltWorks {
  readonly x0: number;
  readonly z0: number;
  readonly x1: number;
  readonly z1: number;
}
const APRON_M = 3.5;

/** Bounds of the salt pans of a zone, null without any. Pure. */
export function saltWorksOf(props: readonly MapProp[]): SaltWorks | null {
  const pans = props.filter((prop) => prop.model === 'salt_pan');
  if (pans.length === 0) return null;
  const half = (prop: MapProp) => Math.max(propSize(prop).width, propSize(prop).depth) / 2;
  return {
    x0: Math.min(...pans.map((p) => p.x - half(p))) - APRON_M,
    z0: Math.min(...pans.map((p) => p.z - half(p))) - APRON_M,
    x1: Math.max(...pans.map((p) => p.x + half(p))) + APRON_M,
    z1: Math.max(...pans.map((p) => p.z + half(p))) + APRON_M,
  };
}

/** Whether a point lies in the basin of a pan: `salt-works.ts` lays its own brine there. Pure. */
export function brineAt(props: readonly MapProp[]): (x: number, z: number) => boolean {
  const pans = props.filter((prop) => prop.model === 'salt_pan');
  const works = saltWorksOf(props);
  return (x, z) => {
    if (!works || x < works.x0 || x > works.x1 || z < works.z0 || z > works.z1) return false;
    return pans.some((pan) => {
      const { width, depth } = propSize(pan);
      const [cos, sin] = [Math.cos(pan.rot), Math.sin(pan.rot)];
      const [dx, dz] = [x - pan.x, z - pan.z];
      // One metre more: the sheet of the water grows by a cell over its bank.
      return (
        Math.abs(dx * cos - dz * sin) <= width / 2 + 1.1 &&
        Math.abs(dx * sin + dz * cos) <= depth / 2 + 1.1
      );
    });
  };
}

/**
 * 0–1 fields of the regions in the shaders. The terrain has the shares of the map in its vertices (`vRegion`: flats, cliffs,
 * whole coast); the mountain ring has none and takes `wRegion`, which follows the borders roughly.
 */
export const REGION_FIELD_GLSL = `
vec2 wRegion(vec3 p) {
  float south = ${southAt('p.z - 32.0 + 30.0 * (wNoise(p.xz / 31.0) - 0.5)')};
  float wander = 46.0 * (wNoise(p.zz / 74.0 + 3.0) - 0.5);
  return south * vec2(1.0 - smoothstep(306.0, 340.0, p.x + wander), smoothstep(742.0, 776.0, p.x + wander));
}
// Heads of basalt columns: x = distance to the nearest joint (m), y = tone of the column, zw = its tilt.
vec4 wColumns(vec2 q, float size) {
  vec2 p = q / size;
  vec2 cell = floor(p);
  vec2 at = fract(p);
  float d1 = 9.0;
  float d2 = 9.0;
  vec2 best = vec2(0.0);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 id = cell + g;
      // Offset rows and a little disorder: hexagons that nature made.
      vec2 o = g + vec2(0.5 + 0.5 * mod(id.y, 2.0) - 0.25, 0.5) + 0.34 * (vec2(wHash(id), wHash(id + 17.3)) - 0.5) - at;
      float d = dot(o, o);
      if (d < d1) { d2 = d1; d1 = d; best = id; } else if (d < d2) { d2 = d; }
    }
  }
  return vec4((sqrt(d2) - sqrt(d1)) * 0.5 * size, wHash(best + 3.1), wHash(best + 8.7) - 0.5, wHash(best + 5.9) - 0.5);
}
// Steep rock of the colour \`c\`: limestone over the flats, basalt columns in the east, unchanged elsewhere.
vec3 wRegionRock(vec3 c, vec2 k, vec3 p, vec3 n, float px) {
  float grey = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(c, grey * vec3(1.74, 1.6, 1.36), k.x);
  if (k.y > 0.0) {
    // Columns side by side along the face: one cell of the horizontal axis each, straight down whatever the slope.
    float side = step(abs(n.z), abs(n.x));
    float u = mix(p.x, p.z, side) / 2.3 + 1.1 * wNoise(vec2(mix(p.x, p.z, side) / 9.0, p.y / 26.0));
    float cell = floor(u);
    // They end at their own heights: from there the next row, a step back.
    float story = floor(p.y / 9.0 + 0.9 * wHash(vec2(cell, 3.0)) + 1.4 * wNoise(p.xz / 21.0));
    float at = fract(u);
    float tone = wHash(vec2(cell, story + 11.0));
    float seen = (1.0 - smoothstep(0.3, 1.1, px)) * (1.0 - smoothstep(0.5, 0.82, n.y));
    float edge = min(at, 1.0 - at);
    float joint = 1.0 - smoothstep(0.02, 0.13 + 0.5 * px, edge);
    // In swathes: here whole organs of them, there the rock is only broken.
    seen *= 0.25 + 0.75 * smoothstep(0.35, 0.6, wNoise(p.xz / 37.0 + p.y / 60.0 + 6.0));
    float col = mix(1.0, (0.82 + 0.34 * tone) * (0.88 + 0.28 * at) * (1.0 - 0.45 * joint), seen);
    c = mix(c, grey * vec3(0.76, 0.8, 0.88) * col, k.y);
  }
  return c;
}
vec3 wRegionRock(vec3 c, vec3 p, vec3 n, float px) { return wRegionRock(c, wRegion(p), p, n, px); }
// Shares of the vertices with a frayed border.
vec2 wRegionOf(vec3 share, vec2 p) {
  return smoothstep(0.12, 0.88, share.xy + 0.34 * (wNoise(p / 7.0 + 21.0) - 0.5) * step(0.01, share.xy) * step(share.xy, vec2(0.99)));
}
`;

/**
 * Ground detail of both regions for the tile shader. Runs after the meadows and banks of the coast
 * (`coastGroundGlsl`); changes `terrainAlbedo`, `terrainBump`, `terrainWet`, `terrainFilm` (a thin sheet of water that
 * mirrors the sky). `terrainPx` = metres per pixel.
 */
export const regionGroundGlsl = (works: SaltWorks | null = null): string =>
  [
    'if (vRegion.x + vRegion.y > 0.0) {',
    '  vec2 region = wRegionOf(vRegion, terrainWp);',
    '  float regionLow = smoothstep(0.86, 0.95, terrainN.y) * (1.0 - vMisc.w);',
    '  if (region.x * regionLow > 0.01) {',
    '    float flatK = region.x * regionLow;',
    // What lies here, from the colour of the vertex: salt is the only ground with much blue in it.
    '    float flatSalt = smoothstep(0.42, 0.58, vColor.b);',
    works
      ? `    float flatWorks = 1.0 - smoothstep(0.0, 2.6, max(max(${f(works.x0)} - terrainWp.x, terrainWp.x - ${f(works.x1)}), max(${f(works.z0)} - terrainWp.y, terrainWp.y - ${f(works.z1)})) + 2.2 * (wNoise(terrainWp / 2.7) - 0.5));`
      : '    const float flatWorks = 0.0;',
    '    flatSalt = max(flatSalt, flatWorks);',
    '    float flatGreen = (1.0 - flatWorks) * smoothstep(0.02, 0.16, (vColor.g - max(vColor.r, vColor.b)) / max(vColor.g, 0.01));',
    '    float flatBare = (1.0 - flatSalt) * (1.0 - flatGreen);',
    '    float flatMud = flatBare * (1.0 - smoothstep(0.3, 0.46, vColor.r));',
    '    float flatNear = 1.0 - smoothstep(0.03, 0.12, terrainPx);',
    // Rills: a net of thin winding lines that widen where they meet.
    '    vec2 rillP = terrainWp / 23.0 + 0.55 * vec2(wNoise(terrainWp / 11.0 + 3.0), wNoise(terrainWp / 11.0 + 9.0));',
    '    float rillA = abs(wNoise(rillP) * 2.0 - 1.0);',
    '    float rillB = abs(wNoise(rillP * 2.3 + 6.1) * 2.0 - 1.0);',
    '    float rillWide = 0.035 + 0.05 * wNoise(terrainWp / 37.0 + 1.0);',
    '    float rillAt = min(rillA, rillB * 1.35 + 0.035);',
    '    float rill = (1.0 - smoothstep(rillWide, rillWide + 0.05 + terrainPx * 0.2, rillAt)) * (flatMud + 0.3 * flatBare) * (1.0 - smoothstep(1424.0, 1444.0, terrainWp.y));',
    '    float rillBank = (1.0 - smoothstep(rillWide + 0.03, rillWide + 0.2, rillAt)) * flatBare * (1.0 - smoothstep(1424.0, 1444.0, terrainWp.y));',
    // Pools stay in the lowest mud.
    '    float pool = smoothstep(0.6, 0.72, wNoise(terrainWp / 9.0 + 14.0) * 0.7 + wNoise(terrainWp / 3.1) * 0.3) * flatMud;',
    '    float water = max(rill, pool) * flatK * smoothstep(0.985, 0.996, terrainN.y) * (1.0 - smoothstep(3.0, 5.0, vTerrainWorld.y));',
    '    float flatSheet = 0.0;',
    '    terrainAlbedo *= 1.0 - 0.24 * rillBank * flatK;',
    // Marks the last tide left: crests a hand apart that fork and die out.
    '    float mark = sin(dot(terrainWp, vec2(2.1, 8.3)) + 5.0 * wNoise(terrainWp / 2.6) + 2.0 * wNoise(terrainWp / 0.9));',
    '    float markK = flatBare * flatK * flatNear * smoothstep(0.35, 0.65, wNoise(terrainWp / 14.0 + 30.0)) * (1.0 - water);',
    '    terrainAlbedo *= 1.0 + 0.09 * mark * markK;',
    '    terrainBump += vec3(0.05, 0.0, 0.2) * mark * markK;',
    // Salt blooms along the edge of what dries, thin and torn.
    '    float bloomN = wNoise(terrainWp / 6.1 + 2.0) * 0.5 + wNoise(terrainWp / 1.7 + 5.0) * 0.3 + terrainFray * 0.2;',
    '    float bloomEdge = 4.0 * flatMud * (1.0 - flatMud);',
    '    float bloom = smoothstep(0.5, 0.72, bloomN + 0.12 * bloomEdge) * flatBare * (0.35 + 0.65 * bloomEdge) * (1.0 - water) * flatK;',
    '    terrainAlbedo = mix(terrainAlbedo, vec3(0.74, 0.72, 0.66), 0.62 * bloom);',
    // The crust of the salt pans of nature: plates with a raised white rim.
    '    if (flatSalt > 0.02) {',
    '      float crustFade = 1.0 - smoothstep(0.035, 0.12, terrainPx);',
    '      vec3 crustC = vec3(0.67, 0.7, 0.735) * (0.86 + 0.2 * wNoise(terrainWp / 7.0 + 8.0) + 0.06 * terrainFray);',
    '      if (crustFade > 0.01) {',
    '        vec4 plate = wColumns(terrainWp + 0.5 * vec2(wNoise(terrainWp / 1.9), wNoise(terrainWp / 1.9 + 4.0)), 1.9);',
    '        float ridge = 1.0 - smoothstep(0.02, 0.13, plate.x);',
    '        float crack = 1.0 - smoothstep(0.0, 0.022 + terrainPx * 0.5, plate.x);',
    '        crustC *= mix(1.0, (0.9 + 0.12 * plate.y) * (1.0 + 0.16 * ridge) * (1.0 - 0.34 * crack), crustFade);',
    '        terrainBump += vec3(plate.z, 0.0, plate.w) * 0.16 * crustFade * flatSalt * flatK;',
    '      }',
    // Old plates, ten metres across, show from afar; brine stands on the lowest of them, a finger deep.
    '      vec4 plain = wColumns(terrainWp + 5.0 * vec2(wNoise(terrainWp / 7.0), wNoise(terrainWp / 7.0 + 9.0)), 11.0);',
    '      crustC *= (0.93 + 0.1 * plain.y) * (1.0 - 0.2 * (1.0 - smoothstep(0.1, 0.55 + terrainPx, plain.x)) * (1.0 - smoothstep(0.5, 1.4, terrainPx)));',
    '      terrainAlbedo = mix(terrainAlbedo, crustC, flatSalt * flatK * 0.92);',
    '      float sheet = smoothstep(0.52, 0.66, wNoise(terrainWp / 31.0 + 17.0) * 0.75 + wNoise(terrainWp / 8.0 + 2.0) * 0.25) * smoothstep(0.75, 1.0, flatSalt) * (1.0 - flatWorks);',
    '      terrainAlbedo *= 1.0 - 0.22 * sheet * flatK;',
    '      flatSheet = 0.75 * sheet * flatK * smoothstep(0.985, 0.996, terrainN.y);',
    '      terrainDry = max(terrainDry, flatSalt * flatK);',
    '    }',
    // Salt meadow: glasswort reddens between the grass.
    '    if (flatGreen > 0.05) {',
    '      float wort = smoothstep(0.52, 0.74, wNoise(terrainWp / 8.0 + 40.0) * 0.7 + wNoise(terrainWp / 1.3) * 0.3) * flatGreen * flatK;',
    '      terrainAlbedo = mix(terrainAlbedo, vec3(0.3, 0.13, 0.085) * (0.7 + 0.7 * terrainFine), 0.42 * wort);',
    '    }',
    '    terrainAlbedo = mix(terrainAlbedo, vec3(0.105, 0.1, 0.082), 0.72 * water);',
    '    terrainFilm = max(water, flatSheet);',
    '  }',
    '  if (region.y * regionLow > 0.01) {',
    '    float windK = region.y * regionLow;',
    // Basalt is the only blue ground here.
    '    float basalt = smoothstep(-0.035, 0.012, vColor.b - vColor.r) * windK;',
    '    if (basalt > 0.02) {',
    '      float headFade = 1.0 - smoothstep(0.03, 0.13, terrainPx);',
    '      vec3 stone = vec3(0.14, 0.152, 0.17) * (0.74 + 0.62 * wNoise(terrainWp / 11.0 + 2.0));',
    '      float joint = 0.0;',
    '      if (headFade > 0.01) {',
    '        vec4 head = wColumns(terrainWp, 1.25);',
    '        joint = (1.0 - smoothstep(0.008, 0.034 + terrainPx, head.x)) * headFade;',
    '        stone *= mix(1.0, (0.66 + 0.7 * head.y) * (0.72 + 0.28 * smoothstep(0.0, 0.16, head.x)), headFade);',
    '        terrainBump += vec3(head.z, 0.0, head.w) * 0.34 * headFade * basalt;',
    '      }',
    // Moss and dust fill the joints, lichen spots the heads.
    '      stone = mix(stone, vec3(0.062, 0.07, 0.045), 0.8 * joint);',
    '      float lichen = smoothstep(0.62, 0.78, wNoise(terrainWp * 1.7 + 3.0) * 0.6 + wNoise(terrainWp / 6.0) * 0.4) * (1.0 - joint);',
    '      stone = mix(stone, mix(vec3(0.36, 0.37, 0.32), vec3(0.42, 0.27, 0.08), step(0.72, wNoise(terrainWp / 3.0 + 50.0))), 0.4 * lichen);',
    // Grass creeps in from the edges, torn along the joints.
    '      float bare = smoothstep(0.24, 0.62, basalt + (wNoise(terrainWp / 2.3) - 0.5) * 0.5 + (terrainFray - 0.5) * 0.2);',
    '      terrainAlbedo = mix(terrainAlbedo, stone, bare * windK);',
    '    }',
    // Heather in the wind: sprigs over dry grass, never a purple blot.
    '    float moor = (1.0 - terrainGreen) * (1.0 - basalt) * windK;',
    '    float sprig = smoothstep(0.45, 0.7, wNoise(terrainWp / 2.4 + 6.0)) * mix(1.0, smoothstep(0.4, 0.8, wNoise(terrainWp * 6.1)), 1.0 - smoothstep(0.03, 0.1, terrainPx));',
    '    terrainAlbedo = mix(terrainAlbedo, vec3(0.25, 0.12, 0.2), 0.42 * sprig * moor);',
    // The cape of the storm: charred ground, and where the bolts ran the sand has melted into pale branches.
    `    vec2 boltP = terrainWp - vec2(${f(STORM_GROUND.x)}, ${f(STORM_GROUND.z)});`,
    '    float boltR = length(boltP);',
    `    if (boltR < ${f(STORM_GROUND.radius * 1.5)}) {`,
    `      float burnt = (1.0 - smoothstep(${f(STORM_GROUND.radius * 0.45)}, ${f(STORM_GROUND.radius)}, boltR + 11.0 * (wNoise(terrainWp / 4.3) - 0.5) + 3.0 * (terrainFray - 0.5))) * windK;`,
    '      terrainAlbedo = mix(terrainAlbedo, vec3(0.05, 0.045, 0.043) * (0.6 + 0.9 * terrainFine), 0.86 * burnt);',
    '      float boltA = atan(boltP.y, boltP.x) * 1.1141 + 0.9 * (wNoise(terrainWp / 2.9 + 3.0) - 0.5) + 0.35 * (wNoise(terrainWp / 0.8) - 0.5);',
    '      float boltSpread = boltR < 4.5 ? 1.0 : (boltR < 10.0 ? 2.0 : 4.0);',
    '      float bolt = abs(fract(boltA * boltSpread) - 0.5) * boltR / boltSpread;',
    '      float boltK = (1.0 - smoothstep(0.02, 0.09 + terrainPx, bolt)) * smoothstep(0.8, 2.0, boltR) * burnt;',
    '      terrainAlbedo = mix(terrainAlbedo, vec3(0.44, 0.4, 0.33), 0.7 * boltK);',
    '    }',
    // The wind combs the grass: long pale streaks across the plateau.
    '    float comb = wNoise(terrainWp * vec2(0.05, 0.31) + vec2(0.7 * wNoise(terrainWp / 19.0), 0.0));',
    '    float combed = smoothstep(0.55, 0.8, comb) * terrainGreen * windK * (1.0 - basalt);',
    '    terrainAlbedo = mix(terrainAlbedo, vec3(0.27, 0.29, 0.11) * (0.8 + 0.4 * terrainFine), 0.3 * combed);',
    '  }',
    '}',
  ].join('\n');

/**
 * The same regions on the far mesh: everything of `regionGroundGlsl` that is wider than a few metres, with the mean of what
 * is finer, or a line runs over the pale flats where the near tiles end. Changes `diffuseColor`; needs `farN`, `farP` (xz).
 */
export const REGION_FAR_GLSL = [
  'if (vRegion.z > 0.0) {',
  '  float farLow = smoothstep(0.86, 0.95, farN.y) * (1.0 - vMisc.w);',
  '  vec2 farRegion = wRegionOf(vRegion, farP) * farLow;',
  '  vec3 farC = diffuseColor.rgb;',
  // The macro tones of the near meadows (dry crests, lush hollows).
  '  float farGreen = clamp((vColor.g - max(vColor.r, vColor.b)) / max(vColor.g, 0.01) * 3.0, 0.0, 1.0) * vRegion.z * farLow;',
  '  float farLush = wNoise(farP / 85.0) * 0.85 + 0.075;',
  '  farC *= mix(vec3(1.0), mix(mix(vec3(1.38, 1.1, 1.3), vec3(1.0), smoothstep(0.15, 0.5, farLush)), vec3(0.7, 0.88, 0.82), smoothstep(0.5, 0.85, farLush)), farGreen);',
  '  if (farRegion.x > 0.01) {',
  '    float flatSalt = smoothstep(0.42, 0.58, vColor.b);',
  '    float flatGreen = smoothstep(0.02, 0.16, (vColor.g - max(vColor.r, vColor.b)) / max(vColor.g, 0.01));',
  '    float flatBare = (1.0 - flatSalt) * (1.0 - flatGreen);',
  '    float flatMud = flatBare * (1.0 - smoothstep(0.3, 0.46, vColor.r));',
  '    vec2 rillP = farP / 23.0 + 0.55 * vec2(wNoise(farP / 11.0 + 3.0), wNoise(farP / 11.0 + 9.0));',
  '    float rill = 1.0 - smoothstep(0.07, 0.26, abs(wNoise(rillP) * 2.0 - 1.0));',
  '    farC *= 1.0 - 0.24 * rill * flatBare * farRegion.x;',
  '    farC = mix(farC, vec3(0.105, 0.1, 0.082), 0.4 * rill * flatMud * farRegion.x);',
  '    float bloomEdge = 4.0 * flatMud * (1.0 - flatMud);',
  '    float bloom = smoothstep(0.5, 0.72, wNoise(farP / 6.1 + 2.0) * 0.5 + 0.25 + 0.12 * bloomEdge) * flatBare * (0.35 + 0.65 * bloomEdge);',
  '    farC = mix(farC, vec3(0.74, 0.72, 0.66), 0.62 * bloom * farRegion.x);',
  '    float sheet = smoothstep(0.52, 0.66, wNoise(farP / 31.0 + 17.0) * 0.75 + wNoise(farP / 8.0 + 2.0) * 0.25) * smoothstep(0.75, 1.0, flatSalt);',
  '    vec3 crustC = vec3(0.67, 0.7, 0.735) * (0.87 + 0.19 * wNoise(farP / 7.0 + 8.0)) * (1.0 - 0.22 * sheet);',
  '    farC = mix(farC, crustC, flatSalt * farRegion.x * 0.92);',
  '    float wort = smoothstep(0.52, 0.74, wNoise(farP / 8.0 + 40.0) * 0.7 + 0.15) * flatGreen;',
  '    farC = mix(farC, vec3(0.3, 0.13, 0.085) * 1.05, 0.42 * wort * farRegion.x);',
  '  }',
  '  if (farRegion.y > 0.01) {',
  '    float basalt = smoothstep(-0.035, 0.012, vColor.b - vColor.r) * farRegion.y;',
  '    vec3 stone = vec3(0.14, 0.152, 0.17) * (0.74 + 0.62 * wNoise(farP / 11.0 + 2.0));',
  '    farC = mix(farC, stone, smoothstep(0.24, 0.62, basalt + (wNoise(farP / 6.0) - 0.5) * 0.4) * farRegion.y);',
  '    farC = mix(farC, vec3(0.25, 0.12, 0.2), 0.19 * (1.0 - farGreen) * (1.0 - basalt) * farRegion.y);',
  '    float comb = wNoise(farP * vec2(0.05, 0.31) + vec2(0.7 * wNoise(farP / 19.0), 0.0));',
  '    farC = mix(farC, vec3(0.27, 0.29, 0.11), 0.3 * smoothstep(0.55, 0.8, comb) * farGreen * (1.0 - basalt) * farRegion.y);',
  '  }',
  '  diffuseColor.rgb = farC;',
  '}',
].join('\n');

/** A thin sheet of water mirrors the horizon; after `#include <lights_fragment_end>`. Needs three's fog colour. */
export const REGION_FILM_GLSL = [
  '#ifdef USE_FOG',
  'if (terrainFilm > 0.01) {',
  '  vec3 filmV = normalize(cameraPosition - vTerrainWorld);',
  `  float filmF = ${f(0.1)} + 0.9 * pow(1.0 - clamp(filmV.y, 0.0, 1.0), 3.0);`,
  '  float filmK = min(filmF, 0.8) * terrainFilm;',
  '  reflectedLight.directDiffuse *= 1.0 - filmK;',
  '  reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse, fogColor * 0.8, filmK);',
  '  reflectedLight.directDiffuse += wSunColor * pow(max(dot(reflect(-filmV, normalize(vec3(terrainBump.x * 0.3, 1.0, terrainBump.z * 0.3))), wSunDirection), 0.0), 180.0) * terrainFilm * 0.5;',
  '}',
  '#endif',
].join('\n');
