/**
 * The hills round Zelená úžlabina and between Jelení paseky and Šerý hvozd (docs/maps.md, ADR 0094). Until release 20261226.1030
 * three ridges of M6.2 stood there, drawn with a ruler. Single hills take their place, of the same form as Hraniční
 * vrchy (./hill-shape): a gentle back anybody climbs, at most one broken face, saddles of open ground between them.
 *
 * Pure functions of the seed with their own random streams (`hashInts(seed, 1010 + k)`).
 */
import type { Biome } from '@ronnage/content-schema';
import { distanceToRect, nearestOnPolyline, smoothstep } from './canvas';
import { HEIGHT_SAMPLES, HEIGHT_SPACING_M, type HeightGrid } from './height-grid';
import { hillHeight, type Hill } from './hill-shape';
import { rect, type Rect } from './layout';
import { fbm, hashInts, valueNoise } from './random';
import { RIVERS, ROADS, VALLEY, WAYSTONES } from './world-layout';

const s = (seed: number, k: number): number => hashInts(seed, 1010 + k);

/**
 * Every face stands where the old ridge was closed: nobody who saved on open ground stands in rock now. The faces look at the
 * lower side of the border, so a newcomer sees a crag there and comes up through the gates and the saddles.
 */
export const RIM_HILLS: readonly Hill[] = [
  // --- east of the valley, north to south
  {
    name: 'Habrový vrch',
    crest: [
      { x: 290, z: 12 },
      { x: 272, z: 40 },
    ],
    height: 14,
    back: 82,
    face: { toward: 236, width: 12 },
  },
  {
    // Between Lesní průsek and Lipová brána, the landmark of both.
    name: 'Lipový kopec',
    crest: [
      { x: 268, z: 82 },
      { x: 279, z: 100 },
    ],
    height: 13,
    back: 62,
    face: { toward: 312, width: 11 },
  },
  {
    // South of Lipová brána. With the next one it keeps the foxes of `glades_1` off the rocky slope.
    name: 'Srnčí vrch',
    crest: [
      { x: 282, z: 162 },
      { x: 272, z: 178 },
    ],
    height: 14,
    back: 64,
    face: { toward: 250, width: 13 },
  },
  {
    name: 'Liščí ostroh',
    crest: [
      { x: 270, z: 212 },
      { x: 281, z: 230 },
    ],
    height: 12,
    back: 60,
    face: { toward: 300, width: 12 },
  },
  {
    // Open all over: from the valley straight up to Vyhlídka nad úžlabinou.
    name: 'Vyhlídková hůrka',
    crest: [
      { x: 262, z: 284 },
      { x: 284, z: 270 },
    ],
    height: 3,
    back: 46,
  },
  // --- south of the valley, east to west
  {
    name: 'Vřesová hůrka',
    crest: [{ x: 234, z: 290 }],
    height: 4,
    back: 42,
  },
  {
    name: 'Vřesový kopec',
    crest: [
      { x: 170, z: 282 },
      { x: 196, z: 273 },
    ],
    height: 9,
    back: 52,
    face: { toward: 198, width: 10 },
  },
  {
    // West of Potoční soutěska. With the next one it keeps the vipers of `heath_1` off the pastures.
    name: 'Potoční kopec',
    crest: [
      { x: 60, z: 278 },
      { x: 78, z: 274 },
      { x: 92, z: 268 },
    ],
    height: 10,
    back: 56,
    face: { toward: 206, width: 11 },
  },
  {
    name: 'Pastevní vrch',
    crest: [
      { x: 18, z: 268 },
      { x: 36, z: 272 },
      { x: 58, z: 282 },
    ],
    height: 13,
    back: 72,
    face: { toward: 150, width: 12 },
  },
  // --- between the glades and the dark wood: closed but for Smolná brána and the southern end, wolves live close behind
  {
    name: 'Jelení vrch',
    crest: [
      { x: 582, z: 12 },
      { x: 566, z: 40 },
      { x: 564, z: 58 },
    ],
    height: 16,
    back: 86,
    face: { toward: 252, width: 14 },
  },
  {
    // North of Smolná brána.
    name: 'Smolný kopec',
    crest: [
      { x: 558, z: 72 },
      { x: 576, z: 101 },
    ],
    height: 13,
    back: 74,
    face: { toward: 300, width: 11 },
  },
  {
    // South of it.
    name: 'Pryskyřičný vrch',
    crest: [
      { x: 577, z: 172 },
      { x: 562, z: 204 },
    ],
    height: 14,
    back: 88,
    face: { toward: 241, width: 13 },
  },
  {
    name: 'Tmavý vrch',
    crest: [
      { x: 562, z: 236 },
      { x: 574, z: 262 },
      { x: 570, z: 288 },
    ],
    height: 12,
    back: 82,
    face: { toward: 290, width: 12 },
  },
];

/** The land the hills may lift (m): nothing outside feels them. */
export const RIM_HILL_RECTS = [
  { x0: 0, z0: 0, x1: 372, z1: 356 },
  { x0: 484, z0: 0, x1: 668, z1: 360 },
] as const;

/**
 * All that changed against release 20261226.1030: these hills, the edge of the dark wood, the bays of the northern, western and eastern rim (./height-grid)
 * and the outline of the two massifs (./heights). The tests hold every other cell and height of the zone to that release.
 */
export const CHANGED_LAND: readonly Rect[] = [
  rect(0, 255, 372, 356),
  rect(255, 0, 372, 356),
  rect(484, 0, 668, 360),
  rect(256, 0, 1024, 52),
  rect(0, 255, 52, 740),
  rect(972, 0, 1024, 850),
  rect(868, 316, 1024, 604),
];

/** Level floor beside a road and the way over which the hills rise to their height (m). */
const GATE_FLOOR_M = 9;
const GATE_RISE_M = 20;
const GATE_ROADS = ROADS.filter(({ id }) =>
  ['trade_east', 'forest_cut', 'linden_trail', 'marsh_path'].includes(id),
);
const LIPOVKA = RIVERS.filter(({ id }) => id === 'lipovka');

/** 0 on the roads, at the brook and at the stones, 1 away from them. */
function calm(x: number, z: number): number {
  let factor = 1;
  const keep = (distance: number, floor: number, rise: number) => {
    factor = Math.min(factor, smoothstep((distance - floor) / rise));
  };
  for (const { points } of GATE_ROADS)
    keep(nearestOnPolyline(points, x, z).distance, GATE_FLOOR_M, GATE_RISE_M);
  for (const { points } of LIPOVKA) keep(nearestOnPolyline(points, x, z).distance, 14, 26);
  for (const stone of WAYSTONES) keep(Math.hypot(stone.x - x, stone.z - z), 12, 24);
  return factor;
}

/** Height (m) of the hills as planned at (x, z), 0 outside them and in the whole valley. */
function planned(x: number, z: number, seed: number): number {
  const box = RIM_HILL_RECTS.find((r) => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1);
  if (!box) return 0;
  // The valley is flat to its last metre; the land rises from there.
  const window = distanceToRect(VALLEY, x, z);
  if (window <= 0) return 0;
  const edge = (d: number) => smoothstep(d / 40);
  const fade = edge(box.x1 - x) * edge(box.z1 - z) * (box.x0 > 0 ? edge(x - box.x0) : 1);
  const rolling = 3 * smoothstep(window / 40) * Math.max(0, fbm(s(seed, 8), x, z, 66) - 0.4);
  const hills = hillHeight(RIM_HILLS, x, z, (k) => s(seed, k));
  return (hills + rolling) * fade * smoothstep(window / 17) * calm(x, z);
}

/** Where the three ridges were closed: only here a hill may have a face. */
export const OLD_RIDGES: readonly Rect[] = [
  rect(256, 0, 283, 52),
  rect(256, 74, 283, 109),
  rect(256, 155, 283, 283),
  rect(0, 256, 93, 283),
  rect(151, 256, 283, 283),
  rect(552, 0, 587, 116),
  rect(552, 163, 587, 293),
];
/** Everywhere else the land with its hills rises at most this much per metre: one walks on it (./slope-rule). */
const OPEN_GRADE = 0.3;
/** Where the plan is steeper than this, it means a face. */
const FACE_GRADE = 0.45;

/**
 * Raises the hills on the finished land. Outside `OLD_RIDGES` they are worn down until the ground is walkable, so
 * nothing that was open closes.
 */
export function raiseRimHills(grid: HeightGrid, seed: number): void {
  const n = HEIGHT_SAMPLES;
  const add = new Float64Array(grid.h.length);
  const face = new Uint8Array(grid.h.length);
  grid.forAll((i, j, x, z) => {
    add[j * n + i] = planned(x, z, seed);
  });
  // A face is steep in the plan already, with a sample of margin: a back never breaks off where the old ridge ended.
  const steep = (i: number, j: number) => {
    const at = (c: number, r: number) =>
      add[Math.min(Math.max(r, 0), n - 1) * n + Math.min(Math.max(c, 0), n - 1)] as number;
    const across = Math.hypot(at(i + 1, j) - at(i - 1, j), at(i, j + 1) - at(i, j - 1));
    return across > 2 * HEIGHT_SPACING_M * FACE_GRADE;
  };
  grid.forAll((i, j, x, z) => {
    if (!OLD_RIDGES.some((r) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1)) return;
    for (let r = j - 1; r <= j + 1; r++)
      for (let c = i - 1; c <= i + 1; c++) if (steep(c, r)) face[j * n + i] = 1;
  });
  const steps = [
    [1, 0],
    [0, 1],
    [1, 1],
    [1, -1],
  ] as const;
  const lower = (a: number, b: number, metres: number): boolean => {
    if (face[a] && face[b]) return false;
    const most =
      (add[b] as number) + OPEN_GRADE * metres - (grid.h[a] as number) + (grid.h[b] as number);
    if ((add[a] as number) <= Math.max(0, most) + 1e-6) return false;
    add[a] = Math.max(0, most);
    return true;
  };
  for (let changed = true; changed;) {
    changed = false;
    for (const { x0, z0, x1, z1 } of RIM_HILL_RECTS) {
      for (let j = z0 / HEIGHT_SPACING_M; j < z1 / HEIGHT_SPACING_M; j++) {
        for (let i = x0 / HEIGHT_SPACING_M; i < x1 / HEIGHT_SPACING_M; i++) {
          for (const [di, dj] of steps) {
            if (j + dj < 0) continue;
            const metres = HEIGHT_SPACING_M * Math.hypot(di, dj);
            const [a, b] = [j * n + i, (j + dj) * n + i + di];
            if (lower(a, b, metres) || lower(b, a, metres)) changed = true;
          }
        }
      }
    }
  }
  for (let k = 0; k < add.length; k++) grid.h[k] = (grid.h[k] as number) + (add[k] as number);
}

/**
 * True where the grass of the valley runs out into the heather south of it: tongues of up to 40 m, so nothing follows z 256.
 */
export function valleyGrassAt(x: number, z: number, seed: number): boolean {
  if (z < VALLEY.z1 || z > VALLEY.z1 + 40 || x > VALLEY.x1 + 50) return false;
  const tongue = 34 * smoothstep((valueNoise(s(seed, 10), x, 0, 27) - 0.2) / 0.6);
  const fray = 9 * (fbm(s(seed, 11), x, z, 13) - 0.5);
  return z - VALLEY.z1 < 3 + tongue + fray;
}

/** The edge of Šerý hvozd before its tongues (x, m), how far they reach (m), and between which z it is redrawn. */
const WOOD_EDGE = { x: 587, reach: 27, from: 20, to: 300 } as const;
/** Trees come out only where the old ridge was closed: none grows on the ground of Smolná brána or west of the crags. */
const WOOD_LEAST_X = 554;
const WOOD_GATE: readonly [number, number] = [112, 167];

/**
 * Ground at the edge of the dark wood, null where it stays as it was: the wood comes over the backs of its hills in
 * tongues, the grass of the glades runs in between them. Biomes stay, so creatures, music and light do not move.
 */
export function woodEdgeAt(
  x: number,
  z: number,
  seed: number,
  biome: Biome,
): 'forest' | 'grass' | null {
  const { x: line, reach, from, to } = WOOD_EDGE;
  if (z < from || z > to || x < WOOD_LEAST_X || x > line + reach + 8) return null;
  const n = (k: number, scale: number) => 2 * valueNoise(s(seed, k), 0, z, scale) - 1;
  const fade = smoothstep((z - from) / 16) * smoothstep((to - z) / 16);
  let tongue = Math.max(-1, Math.min(1, 1.5 * n(12, 31) + 0.5 * n(13, 13))) * reach * fade;
  const gate = Math.max(WOOD_GATE[0] - z, z - WOOD_GATE[1]);
  if (tongue < 0) tongue *= smoothstep(gate / 14);
  const edge = line + tongue + 9 * (fbm(s(seed, 14), x, z, 15) - 0.5);
  // Its own clearings begin a few steps behind the edge, the copses of the glades stay.
  if (x > edge) return x < edge + 14 || biome === 'glades' ? 'forest' : null;
  return biome === 'dusk_forest' ? 'grass' : null;
}
