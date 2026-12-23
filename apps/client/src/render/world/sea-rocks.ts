/**
 * M6.3 rocks of the open sea (docs/milestones/M6.3.md §3.4, docs/modules/client-render-world.md
 * "Pobřeží"). Two meshes and one foam sheet:
 * - crags: the `rock_*` props of the map that stand in the sea (surf rocks and stacks at the lighthouse)
 *   and the needles off the capes. Each is a broken column cut by leaning planes that goes on under the
 *   water, so it stands in the sea instead of floating on it; a wet band and lace mark the waterline;
 * - foam: one ring per crag, laid around its real cross-section at the sea level;
 * - islands: two rows in the haze, height fields with two or three uneven peaks and smooth light.
 * Geometry is pure and deterministic (tested). `sea.ts` owns the layer.
 */
import type { MapProp } from '@ronnage/content-schema';
import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshLambertMaterial,
  Uint32BufferAttribute,
} from 'three';
import type { AtmosphereUniforms } from '../atmosphere';
import { propSize } from '../props';
import type { RenderQuality } from '../render-quality';
import { hash01, valueNoise } from './ground-palette';
import { seaFieldOf, seaVertex, type SeaOpening } from './sea-field';
import {
  ATMOSPHERE_UNIFORMS_GLSL,
  WORLD_NOISE_GLSL,
  bindAtmosphereUniforms,
  glslFloat as f,
} from './shader-chunks';
import { SOUTH_TREES_Z } from './south-look';
import type { TerrainHeights } from './terrain-heights';

// --- crags ------------------------------------------------------------------------------------------

/** A rock standing in the sea: base radius at the waterline and height above it (m). */
export interface SeaCrag {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly height: number;
}

/** This share of a crag's whole height lies under the water, and at least so many metres. */
export const CRAG_SUNK_SHARE = 0.4;
export const CRAG_MIN_FOOT_M = 1.2;
/** The feet of the high stacks reach at least this deep (m). */
const STACK_FOOT_M = 6;
const STACK_HEIGHT_M = 6;

/** Depth of the foot of a crag below the sea level (m). */
export const cragFootM = (height: number): number =>
  Math.max(
    (height * CRAG_SUNK_SHARE) / (1 - CRAG_SUNK_SHARE),
    height >= STACK_HEIGHT_M ? STACK_FOOT_M : CRAG_MIN_FOOT_M,
  );

const ROCK_MODELS: ReadonlySet<MapProp['model']> = new Set(['rock_small', 'rock_large']);

/** Whether a map prop is a rock out in the sea (drawn here, not by the vegetation layer). */
export function isSeaRock(prop: MapProp, heights: TerrainHeights): boolean {
  if (!ROCK_MODELS.has(prop.model) || prop.z < SOUTH_TREES_Z) return false;
  if (heights.groundTypeAt(prop.x, prop.z) !== 'water') return false;
  const field = seaFieldOf(heights.ground);
  if (!field) return false;
  const at: [number, number, number] = [0, 0, 0];
  seaVertex(field, Math.round(prop.x / field.cellSize), Math.round(prop.z / field.cellSize), at);
  return at[0] > 0.5;
}

/** Small surf rocks stay low and broad, the big ones rise as stacks. */
export function cragOf(prop: MapProp): SeaCrag {
  const radius = propSize(prop).width / 2;
  const tall = 0.62 + 1.25 * Math.min(Math.max((radius - 2) / 3, 0), 1);
  const roll = hash01(Math.round(prop.x * 4), Math.round(prop.z * 4), 811);
  return { x: prop.x, z: prop.z, radius, height: radius * tall * (0.75 + 0.6 * roll) };
}

/** Needles off a cape: offset outwards from the opening's end, distance beyond the edge, size. */
const NEEDLES: ReadonlyArray<readonly [number, number, number, number]> = [
  [8, 62, 7, 15],
  [16, 70, 4, 6],
  [38, 118, 12, 30],
  [26, 128, 6, 11],
  [50, 112, 4.5, 5],
  [2, 146, 5, 9],
  [74, 186, 15, 38],
  [60, 178, 7, 14],
];

/** Rock needles and their splinters beside the ends of the openings. Pure. */
export function seaNeedles(depth: number, openings: readonly SeaOpening[]): SeaCrag[] {
  if (openings.length === 0) return [];
  const from = Math.min(...openings.map((opening) => opening.from));
  const to = Math.max(...openings.map((opening) => opening.to));
  return NEEDLES.flatMap(([out, z, radius, height], k) => [
    { x: from - out, z: depth + z, radius, height },
    {
      // The two capes are not mirror images: the eastern needles stand farther out and higher.
      x: to + out * 0.8 + 12,
      z: depth + z * 0.86 + (k % 4 === 2 || k % 4 === 3 ? 20 : 0),
      radius: radius * 1.15,
      height: height * 1.2,
    },
  ]);
}

/** Planes a crag is cut by, and how many sides and rings its mesh has. */
const PLANES = 7;
const cragSides = (radius: number): number =>
  radius < 1 ? 7 : radius < 2 ? 12 : radius < 5 ? 16 : 20;
const cragRings = (height: number): number =>
  height < 1.1 ? 2 : height < 3 ? 5 : height < 10 ? 8 : 11;
/** Stones on the beach get a coarser ring of foam. */
const foamSteps = (radius: number): number => (radius < 1 ? 14 : FOAM_STEPS);

/** Distance from the axis of a crag to its flank at `angle` and height `y` over the sea (m). Pure. */
export const cragRadiusAt = (crag: SeaCrag, angle: number, y: number): number =>
  cragFlank(crag, angle, y).radius;

/** Flank of a crag: its radius and the number of the plane (and ledge) that cuts it there. */
function cragFlank(
  crag: SeaCrag,
  angle: number,
  y: number,
): { readonly radius: number; readonly plane: number } {
  const seedX = Math.round(crag.x * 4);
  const seedZ = Math.round(crag.z * 4);
  const roll = (k: number, salt: number) => hash01(seedX + k * 37, seedZ, 820 + salt);
  const t = y / crag.height;
  // Tall stacks draw in towards a narrow head.
  const taper = 0.38 * Math.min(Math.max(crag.height / crag.radius - 0.9, 0), 1);
  let radius = Infinity;
  let plane = 0;
  for (let k = 0; k < PLANES; k++) {
    const facing = Math.cos(angle - ((k + 0.75 * roll(k, 0)) / PLANES) * Math.PI * 2);
    if (facing < 0.2) continue;
    const lean = 0.12 + 0.42 * roll(k, 2) ** 1.6;
    let distance = crag.radius * (0.72 + 0.36 * roll(k, 1));
    // Above the water the planes lean in, below it the foot spreads.
    distance *=
      t >= 0
        ? (1 - lean * t) * (1 - taper * t * t)
        : 1 + 0.32 * Math.min(-y / cragFootM(crag.height), 1);
    // Ledges: a plane steps back once or twice on its way up.
    let ledge = 0;
    if (t > 0.3 + 0.25 * roll(k, 3)) {
      distance *= 0.9 - 0.12 * roll(k, 4);
      ledge = 1;
    }
    if (t > 0.62 + 0.2 * roll(k, 5)) {
      distance *= 0.86 - 0.16 * roll(k, 6);
      ledge = 2;
    }
    if (distance / facing >= radius) continue;
    radius = distance / facing;
    plane = k * 3 + ledge;
  }
  return { radius: Math.min(radius, crag.radius * 1.35), plane };
}

/** Lace around a crag: how far out it reaches (m). */
const foamReachM = (radius: number): number => 1 + 0.42 * Math.min(radius, 6);

export interface CragArrays {
  /** Triangle soup (flat facets) with linear vertex colours. */
  readonly positions: Float32Array;
  readonly colors: Float32Array;
  /** Height of every vertex over the water (m). */
  readonly above: Float32Array;
  /** Foam rings: position, (0 at the rock … 1 at the outer rim, metres along the waterline). */
  readonly foam: {
    readonly positions: Float32Array;
    readonly coords: Float32Array;
    readonly index: Uint32Array;
  };
}

const STONE = new Color(0x77716a);
const COOL = new Color(0x646b75);
const MOSS = new Color(0x5d7444);
/** Points of one foam ring. */
const FOAM_STEPS = 32;
/** The foam floats this far above the water (m). */
const FOAM_LIFT_M = 0.03;

/** Mesh of the crags around the sea level, with their foam. Pure. */
export function buildCragArrays(crags: readonly SeaCrag[], level: number): CragArrays {
  const positions: number[] = [];
  const colors: number[] = [];
  const above: number[] = [];
  const foamPositions: number[] = [];
  const foamCoords: number[] = [];
  const foamIndex: number[] = [];
  const tint = new Color();
  type Corner = readonly [number, number, number];
  for (const crag of crags) {
    const { x, z, radius, height } = crag;
    const seed = Math.round(x * 4) * 31 + Math.round(z * 4);
    const sides = cragSides(radius);
    const rings = cragRings(height);
    const foot = cragFootM(height);
    // The top slopes to one side and breaks off unevenly: never a flat cut.
    const dip = hash01(seed, 4, 834) * Math.PI * 2;
    const rows: Corner[][] = [];
    for (let j = 0; j <= rings + 1; j++) {
      // One ring under the water, one on it, the others up to the broken rim of the top.
      const y = j === 0 ? -foot : (height * (j - 1)) / rings;
      const row: Corner[] = [];
      for (let i = 0; i < sides; i++) {
        const angle = (i / sides) * Math.PI * 2;
        const chip = 0.985 + 0.03 * hash01(i + j * 41, seed, 832);
        const r = cragRadiusAt(crag, angle, y) * (j > 1 ? chip : 1);
        const slope = 1 - 0.2 * (1 + Math.cos(angle - dip));
        const rim =
          j > rings
            ? slope * (0.72 + 0.34 * hash01(i >> 1, j, seed % 997))
            : 1 - (1 - slope) * ((j - 1) / rings) ** 2 * 0.9;
        row.push([x + Math.cos(angle) * r, level + y * rim, z + Math.sin(angle) * r]);
      }
      rows.push(row);
    }
    const face = (a: Corner, b: Corner, c: Corner, top = false) => {
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
      const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as const;
      const ny = u[2] * v[0] - u[0] * v[2];
      const up = ny / (Math.hypot(u[1] * v[2] - u[2] * v[1], ny, u[0] * v[1] - u[1] * v[0]) || 1);
      const middle = (a[1] + b[1] + c[1]) / 3 - level;
      // One tone for a whole plane, so it reads as broken stone and not as a mosaic.
      const angle = Math.atan2((a[2] + b[2] + c[2]) / 3 - z, (a[0] + b[0] + c[0]) / 3 - x);
      const { plane } = cragFlank(crag, angle, middle);
      const shade = top ? 1.06 : 0.9 + 0.17 * hash01(plane, seed, 833);
      tint.copy(STONE).lerp(COOL, valueNoise(a[0] / 11, a[2] / 11, 9));
      if (up > 0.6 && middle > 3) tint.lerp(MOSS, 0.75);
      tint.multiplyScalar(shade);
      for (const p of [a, b, c]) {
        positions.push(p[0], p[1], p[2]);
        colors.push(tint.r, tint.g, tint.b);
        above.push(p[1] - level);
      }
    };
    for (let j = 0; j <= rings; j++) {
      for (let i = 0; i < sides; i++) {
        const next = (i + 1) % sides;
        const [a, b] = [rows[j]![i]!, rows[j]![next]!];
        const [c, d] = [rows[j + 1]![i]!, rows[j + 1]![next]!];
        face(a, c, b);
        face(b, c, d);
      }
    }
    const rim = rows[rings + 1]!;
    const summit: Corner = [
      x + (hash01(seed, 1, 834) - 0.5) * radius * 0.3,
      level + height * (0.7 + 0.16 * hash01(seed, 2, 834)),
      z + (hash01(seed, 3, 834) - 0.5) * radius * 0.3,
    ];
    for (let i = 0; i < sides; i++) face(rim[i]!, summit, rim[(i + 1) % sides]!, true);

    const base = foamPositions.length / 3;
    let along = 0;
    const steps = foamSteps(radius);
    for (let i = 0; i <= steps; i++) {
      const angle = (i / steps) * Math.PI * 2;
      const inner = cragRadiusAt(crag, angle, 0);
      // The swell comes from the south: more lace on the open side.
      const reach = foamReachM(radius) * (0.75 + 0.5 * Math.max(Math.sin(angle), 0));
      for (const [k, r] of [inner * 0.93, inner + reach].entries()) {
        foamPositions.push(x + Math.cos(angle) * r, level + FOAM_LIFT_M, z + Math.sin(angle) * r);
        foamCoords.push(k, along);
      }
      along += (inner * Math.PI * 2) / steps;
      if (i === 0) continue;
      const k = base + i * 2;
      foamIndex.push(k - 2, k, k - 1, k - 1, k, k + 1);
    }
  }
  return {
    positions: Float32Array.from(positions),
    colors: Float32Array.from(colors),
    above: Float32Array.from(above),
    foam: {
      positions: Float32Array.from(foamPositions),
      coords: Float32Array.from(foamCoords),
      index: Uint32Array.from(foamIndex),
    },
  };
}

// --- islands ----------------------------------------------------------------------------------------

/** One peak of an island: offset from its middle and width (shares of its size), share of its height. */
type Peak = readonly [dx: number, dz: number, width: number, height: number];

/** A far island: middle, half size along x and z, height of its highest peak (m). */
export interface SeaIsland {
  readonly x: number;
  readonly z: number;
  readonly halfX: number;
  readonly halfZ: number;
  readonly height: number;
  readonly peaks: readonly Peak[];
  /** 0 = first row, 1 = the pale row behind it. */
  readonly haze: number;
}

/**
 * Far islands: offset from the middle of the openings (m), distance beyond the edge, half size along x,
 * height, peaks, row. No two alike, none with a flat top.
 */
const ISLANDS: ReadonlyArray<readonly [number, number, number, number, readonly Peak[], 0 | 1]> = [
  // A tall stack split in two, its splinter, a broad mountain, a long low cape, a tooth.
  [
    -345,
    760,
    74,
    122,
    [
      [-0.16, 0, 0.5, 0.86],
      [0.2, 0.1, 0.42, 1],
      [0.56, 0, 0.34, 0.34],
    ],
    0,
  ],
  [
    -240,
    800,
    40,
    46,
    [
      [-0.2, 0, 0.55, 1],
      [0.38, 0, 0.42, 0.62],
    ],
    0,
  ],
  [
    -95,
    930,
    196,
    86,
    [
      [-0.12, 0, 0.42, 1],
      [0.24, 0, 0.36, 0.72],
      [-0.52, 0, 0.34, 0.42],
    ],
    0,
  ],
  [
    215,
    880,
    240,
    30,
    [
      [-0.5, 0, 0.4, 0.7],
      [0.05, 0, 0.5, 0.86],
      [0.55, 0, 0.36, 1],
    ],
    0,
  ],
  [
    330,
    850,
    62,
    58,
    [
      [-0.22, 0, 0.46, 1],
      [0.28, 0, 0.4, 0.66],
    ],
    0,
  ],
  [
    475,
    740,
    128,
    100,
    [
      [0.1, 0, 0.42, 1],
      [-0.32, 0, 0.36, 0.68],
      [0.55, 0, 0.32, 0.4],
    ],
    0,
  ],
  [
    830,
    560,
    170,
    124,
    [
      [0, 0, 0.5, 1],
      [-0.42, 0, 0.36, 0.62],
      [0.5, 0, 0.3, 0.5],
    ],
    0,
  ],
  // The second row, one tone paler.
  [
    -560,
    900,
    210,
    118,
    [
      [-0.25, 0, 0.42, 1],
      [0.24, 0, 0.44, 0.74],
      [0.62, 0, 0.3, 0.4],
    ],
    1,
  ],
  [
    -215,
    975,
    120,
    74,
    [
      [-0.2, 0, 0.42, 0.7],
      [0.25, 0, 0.42, 1],
    ],
    1,
  ],
  [
    95,
    985,
    170,
    92,
    [
      [-0.34, 0, 0.36, 0.6],
      [0.06, 0, 0.36, 1],
      [0.48, 0, 0.36, 0.72],
    ],
    1,
  ],
  [
    610,
    900,
    230,
    78,
    [
      [-0.4, 0, 0.4, 0.8],
      [0.1, 0, 0.4, 1],
      [0.55, 0, 0.35, 0.56],
    ],
    1,
  ],
];

/** Two rows of islands before a sea with these openings. Pure. */
export function seaIslands(depth: number, openings: readonly SeaOpening[]): SeaIsland[] {
  if (openings.length === 0) return [];
  const from = Math.min(...openings.map((opening) => opening.from));
  const to = Math.max(...openings.map((opening) => opening.to));
  const middle = (from + to) / 2;
  return ISLANDS.map(([x, z, halfX, height, peaks, haze]) => ({
    x: middle + x,
    z: depth + z,
    halfX,
    halfZ: Math.min(halfX * 0.7, 70),
    height,
    peaks,
    haze,
  }));
}

/** Columns and rows of one island's height field. */
const ISLAND_COLS = 40;
const ISLAND_ROWS = 10;
/** Islands go on this far under the water (m). */
export const ISLAND_FOOT_M = 6;

/** Height of an island over the sea at (u, v) in −1…1 of its size (m; < 0 = under water). Pure. */
export function islandHeightAt(island: SeaIsland, u: number, v: number): number {
  const seed = Math.abs(Math.round(island.x * 3 + island.z)) % 9973;
  const wx = u + 0.1 * (valueNoise(u * 4 + 9, v * 3 + 9, seed) - 0.5);
  let top = 0;
  for (const [dx, dz, width, height] of island.peaks) {
    const d = Math.hypot(wx - dx, (v - dz) * 0.8) / width;
    // Steep shoulders under a blunt head, long feet.
    top = Math.max(top, (height * 1.12) / (1 + (d * 1.25) ** 2.6) - 0.12);
  }
  const ridges =
    0.72 +
    0.4 * valueNoise(u * 7 + 3, v * 4 + 3, seed + 1) +
    0.24 * valueNoise(u * 17, v * 9, seed);
  const rim = Math.min((1 - Math.max(Math.abs(u), Math.abs(v))) / 0.12, 1);
  return (top * ridges * island.height + 3) * rim - ISLAND_FOOT_M * (1 - rim);
}

export interface IslandArrays {
  readonly positions: Float32Array;
  /** Per vertex: height share of the island (0 at the water … 1 at its top) and its row. */
  readonly info: Float32Array;
  readonly index: Uint32Array;
}

/** Height fields of the islands, one indexed mesh (smooth normals are computed from it). Pure. */
export function buildIslandArrays(islands: readonly SeaIsland[], level: number): IslandArrays {
  const positions: number[] = [];
  const info: number[] = [];
  const index: number[] = [];
  const stride = ISLAND_COLS + 1;
  for (const island of islands) {
    const base = positions.length / 3;
    for (let j = 0; j <= ISLAND_ROWS; j++) {
      for (let i = 0; i <= ISLAND_COLS; i++) {
        const u = (i / ISLAND_COLS) * 2 - 1;
        const v = (j / ISLAND_ROWS) * 2 - 1;
        const y = islandHeightAt(island, u, v);
        // An ellipse, not a rectangle: the corners pull in.
        const round = Math.sqrt(1 - 0.45 * v * v);
        positions.push(island.x + u * round * island.halfX, level + y, island.z + v * island.halfZ);
        info.push(Math.max(y, 0) / island.height, island.haze);
        if (i === ISLAND_COLS || j === ISLAND_ROWS) continue;
        const a = base + j * stride + i;
        index.push(a, a + stride, a + 1, a + 1, a + stride, a + stride + 1);
      }
    }
  }
  return {
    positions: Float32Array.from(positions),
    info: Float32Array.from(info),
    index: Uint32Array.from(index),
  };
}

// --- materials --------------------------------------------------------------------------------------

/**
 * Haze of rocks far out: one tone a step darker than the sky behind them, a little of their own
 * shading, paler towards the water and in the second row. Rain and fog weather swallow them.
 */
const FAR_TONE_GLSL = (from: number, to: number, share: string, haze: string): string =>
  [
    '#if defined( USE_FOG ) && defined( FOG_EXP2 )',
    'vec3 rockLit = gl_FragColor.rgb;',
    '#endif',
    '#include <fog_fragment>',
    '#if defined( USE_FOG ) && defined( FOG_EXP2 )',
    '{',
    '  vec3 rockMist = mix(fogColor, ronnageFogScatter.rgb, clamp(fogSunAmount, 0.0, 1.0));',
    '  vec3 rockDir = (vFogWorldPosition - cameraPosition) / max(fogDist, 1e-3);',
    '  vec3 rockSky = mix(uRockHorizon, uRockZenith, 1.0 - exp(-max(rockDir.y, 0.0) * 5.5));',
    '  rockSky = mix(rockMist, rockSky, smoothstep(-0.012, 0.075, rockDir.y));',
    '  const vec3 rockY = vec3(0.2126, 0.7152, 0.0722);',
    '  float rockLuma = dot(rockLit, rockY) / max(dot(rockSky, rockY), 0.02);',
    `  float rockUp = clamp(${share}, 0.0, 1.0);`,
    '  vec3 rockTone = rockSky * mix(vec3(0.64, 0.72, 0.8), vec3(0.46, 0.54, 0.65), smoothstep(0.0, 0.85, rockUp));',
    '  rockTone *= mix(0.86, 1.2, clamp(rockLuma * 1.3, 0.0, 1.0));',
    // The mist lies on the water and thins out over the lower third.
    `  rockTone = mix(rockTone, rockMist, 0.3 * pow(1.0 - smoothstep(0.0, 0.42, rockUp), 1.5));`,
    `  rockTone = mix(rockTone, rockSky, ${haze} * 0.5);`,
    '  float rockClear = 1.0 - smoothstep(0.0009, 0.0024, fogDensity);',
    '  rockTone = mix(rockMist, rockTone, rockClear);',
    `  gl_FragColor.rgb = mix(gl_FragColor.rgb, rockTone, smoothstep(${f(from)}, ${f(to)}, fogDist));`,
    '}',
    '#endif',
  ].join('\n');

function rockMaterial(
  name: string,
  uniforms: AtmosphereUniforms,
  patch: { vertexHead: string; vertex: string; color: string; fog: string },
  parameters: ConstructorParameters<typeof MeshLambertMaterial>[0],
): MeshLambertMaterial {
  const material = new MeshLambertMaterial(parameters);
  material.name = `sea:${name}`;
  material.customProgramCacheKey = () => `sea-${name}`;
  material.onBeforeCompile = (shader) => {
    bindAtmosphereUniforms(shader, uniforms);
    shader.uniforms.uRockHorizon = uniforms.uSkyHorizon;
    shader.uniforms.uRockZenith = uniforms.uSkyZenith;
    const varyings = 'varying vec3 vRock;\nvarying vec2 vRockInfo;';
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${varyings}\n${patch.vertexHead}`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\nvRock = position;\n${patch.vertex}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\n${varyings}\nuniform vec3 uRockHorizon;\nuniform vec3 uRockZenith;\n${ATMOSPHERE_UNIFORMS_GLSL}\n${WORLD_NOISE_GLSL}`,
      )
      .replace('#include <color_fragment>', `#include <color_fragment>\n${patch.color}`)
      .replace('#include <fog_fragment>', patch.fog);
  };
  return material;
}

/** Wet band above the waterline (m) and the pale salt line on top of it. */
const WET_BAND_M = 0.42;

function cragMaterial(uniforms: AtmosphereUniforms): MeshLambertMaterial {
  const color = [
    'float cragY = vRockInfo.x;',
    'float cragPx = length(fwidth(vRock));',
    'float cragGrain = wNoise(vRock.xz * 0.9 + vRock.y * 1.7) * 0.6 + wNoise(vRock.zy * 2.3) * 0.4;',
    'diffuseColor.rgb *= mix(1.0, 0.78 + 0.44 * cragGrain, 1.0 - smoothstep(0.2, 1.2, cragPx));',
    // Strata: thin dark partings that dip a little.
    'float cragBand = vRock.y * 0.55 + 1.6 * wNoise(vRock.xz / 5.0);',
    'diffuseColor.rgb *= 1.0 - 0.24 * smoothstep(0.4, 0.5, abs(fract(cragBand) - 0.5)) * smoothstep(0.35, 0.65, cragGrain) * (1.0 - smoothstep(0.1, 0.4, cragPx));',
    `float cragWet = 1.0 - smoothstep(${f(WET_BAND_M * 0.75)}, ${f(WET_BAND_M * 1.35)}, cragY + (cragGrain - 0.5) * 0.45);`,
    `float cragSalt = smoothstep(${f(WET_BAND_M)}, ${f(WET_BAND_M * 1.6)}, cragY) * (1.0 - smoothstep(${f(WET_BAND_M * 1.8)}, ${f(WET_BAND_M * 3.2)}, cragY + (cragGrain - 0.5) * 0.6));`,
    'diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.3 + 0.015, cragSalt * 0.5);',
    'diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.3, 0.34, 0.33), cragWet);',
    // Lace that climbs the rock with every swell.
    'float cragLap = 0.07 + 0.06 * sin(wTime * 0.9 + vRock.x * 0.35);',
    'float cragLace = (1.0 - smoothstep(cragLap * 0.4, cragLap + 0.1, cragY + 0.1 * (wNoise(vRock.xz * 3.1 + wTime * 0.4) - 0.4)));',
    'diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.74, 0.82, 0.83), cragLace * 0.75);',
  ].join('\n');
  return rockMaterial(
    'crags',
    uniforms,
    {
      vertexHead: 'attribute float cragAbove;',
      vertex: 'vRockInfo = vec2(cragAbove, 0.0);',
      color,
      fog: FAR_TONE_GLSL(420, 800, 'vRockInfo.x / 30.0', '0.0'),
    },
    { vertexColors: true, flatShading: true },
  );
}

function foamMaterial(uniforms: AtmosphereUniforms): MeshLambertMaterial {
  const color = [
    'float laceOut = vRockInfo.x;',
    'float laceN = wNoise(vRock.xz * 1.3 + vec2(wTime * 0.12, 0.0)) * 0.55 + wNoise(vRock.xz * 3.4 - wTime * 0.17) * 0.45;',
    // A solid seam at the rock and one ragged ring that spreads and thins.
    'float lacePhase = fract(wTime * 0.11 + 0.35 * wNoise(vRock.xz / 6.0));',
    'float laceRing = (1.0 - smoothstep(0.0, 0.16, abs(laceOut - 0.2 - 0.7 * lacePhase) + 0.16 * (laceN - 0.5))) * (1.0 - lacePhase);',
    'float laceSeam = 1.0 - smoothstep(0.04, 0.42, laceOut + 0.42 * (laceN - 0.42));',
    'float laceA = max(laceSeam * 0.95, laceRing * 0.7 * smoothstep(0.3, 0.6, laceN));',
    'laceA *= 1.0 - smoothstep(0.75, 1.0, laceOut);',
    'diffuseColor.a *= laceA;',
  ].join('\n');
  return rockMaterial(
    'foam',
    uniforms,
    {
      vertexHead: 'attribute vec2 foamAt;',
      vertex: 'vRockInfo = foamAt;',
      color,
      fog: '#include <fog_fragment>',
    },
    { color: 0xdfe9e8, transparent: true, depthWrite: false },
  );
}

function islandMaterial(uniforms: AtmosphereUniforms): MeshLambertMaterial {
  return rockMaterial(
    'islands',
    uniforms,
    {
      vertexHead: 'attribute vec2 islandAt;',
      vertex: 'vRockInfo = islandAt;',
      color: '',
      fog: FAR_TONE_GLSL(360, 700, 'vRockInfo.x', 'vRockInfo.y'),
    },
    { color: 0x7e8690 },
  );
}

// --- layer ------------------------------------------------------------------------------------------

export interface SeaRocks {
  readonly group: Group;
  setQuality(quality: RenderQuality): void;
  dispose(): void;
}

export function createSeaRocks(
  crags: readonly SeaCrag[],
  islands: readonly SeaIsland[],
  level: number,
  uniforms: AtmosphereUniforms,
): SeaRocks {
  const group = new Group();
  group.name = 'sea:rocks';
  const cragArrays = buildCragArrays(crags, level);
  const cragGeometry = new BufferGeometry();
  cragGeometry.setAttribute('position', new Float32BufferAttribute(cragArrays.positions, 3));
  cragGeometry.setAttribute('color', new Float32BufferAttribute(cragArrays.colors, 3));
  cragGeometry.setAttribute('cragAbove', new Float32BufferAttribute(cragArrays.above, 1));
  cragGeometry.computeVertexNormals();
  const cragMesh = new Mesh(cragGeometry, cragMaterial(uniforms));
  cragMesh.name = 'sea:crags';

  const { foam } = cragArrays;
  const foamGeometry = new BufferGeometry();
  foamGeometry.setAttribute('position', new Float32BufferAttribute(foam.positions, 3));
  foamGeometry.setAttribute('foamAt', new Float32BufferAttribute(foam.coords, 2));
  const up = new Float32Array(foam.positions.length);
  for (let i = 1; i < up.length; i += 3) up[i] = 1;
  foamGeometry.setAttribute('normal', new Float32BufferAttribute(up, 3));
  foamGeometry.setIndex(new Uint32BufferAttribute(foam.index, 1));
  const foamMesh = new Mesh(foamGeometry, foamMaterial(uniforms));
  foamMesh.name = 'sea:foam';
  // After the water (render order 1), which writes no depth.
  foamMesh.renderOrder = 2;

  const islandArrays = buildIslandArrays(islands, level);
  const islandGeometry = new BufferGeometry();
  islandGeometry.setAttribute('position', new Float32BufferAttribute(islandArrays.positions, 3));
  islandGeometry.setAttribute('islandAt', new Float32BufferAttribute(islandArrays.info, 2));
  islandGeometry.setIndex(new Uint32BufferAttribute(islandArrays.index, 1));
  islandGeometry.computeVertexNormals();
  const islandMesh = new Mesh(islandGeometry, islandMaterial(uniforms));
  islandMesh.name = 'sea:islands';

  const meshes = [cragMesh, foamMesh, islandMesh];
  for (const mesh of meshes) mesh.geometry.computeBoundingSphere();
  group.add(...meshes);
  return {
    group,
    setQuality(quality) {
      // The linear fog of `low` ends long before the islands.
      islandMesh.visible = quality.fogMode === 'height';
    },
    dispose() {
      for (const mesh of meshes) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      group.removeFromParent();
    },
  };
}
