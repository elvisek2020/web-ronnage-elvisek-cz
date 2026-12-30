/**
 * M4.17 §2 W6, last step of the heights of the old land: every water gets ONE surface that meets its banks.
 *
 * Settlements, roads and stones pull the ground in cones of 200 m after the lake and the rivers are carved, so
 * the banks stood up to 2.6 m apart and the water (the client draws it 0.15 m under its lowest bank) climbed and
 * hung over the shore. Here the finished land is bent back to the water, over a short belt only:
 *
 * - the lake: shore line exactly `LAKE.shore` all round, bed below it, banks inside a cone;
 * - rivers: one level per cross-section, never rising downstream; the Mlžná leaves through a notch in the rim;
 * - the pools of the marsh, the pool of the chapel and of Bílá stužka: one level each;
 * - road beds beside all that: grade-limited again; piers, islet and stone ford at their fixed levels.
 */
import { clamp01, lerp, nearestOnPolyline, pointAt, polylineLength, smoothstep } from './canvas';
import {
  coneClamp,
  gradeLimitBelow,
  HEIGHT_SPACING_M,
  lakeDistance,
  profileAt,
  rimDepth,
  sampleAlong,
  type HeightGrid,
  type RiverProfile,
} from './height-grid';
import { type Point } from './layout';
import { marshPools, type Pool } from './pools';
import { worldDistances } from './regions';
import {
  CHAPEL_POOL,
  LAKE,
  PIERS,
  RIBBON_GLEN,
  RIBBON_OUTLET,
  RIBBON_POOL,
  RIVERS,
  ROADS,
  STAG_FORD,
  STAG_ISLE,
  VALLEY,
} from './world-layout';

/**
 * A bank keeps the level of its water this far (m): a land cell beside the water reads samples of the 4 m grid
 * up to a diagonal away, so a shorter shelf would tilt the shore line.
 */
const SHELF_M = 6;
/** Banks rise or fall at most this much per metre beside the water, and blend into the land up to here (m). */
const BANK_CONE = 0.2;
const BANK_REACH_M = 26;
/** River banks blend over a little more: a brook cuts deeper than a lake. */
const RIVER_REACH_M = 34;
/** A river lies on the level of the lake from here on (m before the shore). */
const MOUTH_M = 22;
/** Bed of the lake: level with the shore for 4 m (the drawn bed lies 0.6 m deeper), then down. */
const LAKE_SHELF_M = 4;
const LAKE_BED_SLOPE = 0.3;
const LAKE_BED_M = -6;
/** Reach of the slopes around ford, piers and islet: down to the bed, or a step would stand in the water (m). */
const BED_REACH_M = 24;
/** Bed of a river in the field, where the river is wide enough to hold a sample. */
const RIVER_BED_M = 0.55;
/** No bed under a bridge or a ford: the field carries whoever walks there (m from the road). */
const BRIDGE_M = 9;
/** Steepest fall of a river and steepest road beside the water. */
const RIVER_FALL = 0.092;
const ROAD_BED_GRADE = 0.095;
const ROAD_BED_CORE_M = 6;
const ROAD_BED_REACH_M = 20;
/** Walls of the notch in which the Mlžná leaves the world (rise per metre). */
const NOTCH_WALL = 1.3;

export interface SettledWaters {
  /** Bank level of every river (`RIVERS` order), sampled along it. */
  rivers: RiverProfile[];
  pools: Pool[];
}

/** Calls fn for every sample within `reach` of the polyline. */
function alongside(
  grid: HeightGrid,
  points: readonly Point[],
  reach: number,
  fn: (i: number, j: number, x: number, z: number, distance: number, s: number) => void,
): void {
  const xs = points.map((p) => p.x);
  const zs = points.map((p) => p.z);
  grid.forBox(
    Math.min(...xs) - reach,
    Math.min(...zs) - reach,
    Math.max(...xs) + reach,
    Math.max(...zs) + reach,
    (i, j, x, z) => {
      const { distance, s } = nearestOnPolyline(points, x, z);
      if (distance < reach) fn(i, j, x, z, distance, s);
    },
  );
}

const inWindow = (x: number, z: number) => x <= VALLEY.x1 && z <= VALLEY.z1;

function settleLake(grid: HeightGrid): void {
  grid.forBox(
    LAKE.x - LAKE.rx - BANK_REACH_M,
    LAKE.z - LAKE.rz - BANK_REACH_M,
    LAKE.x + LAKE.rx + BANK_REACH_M,
    LAKE.z + LAKE.rz + BANK_REACH_M,
    (i, j, x, z) => {
      const d = lakeDistance(x, z);
      if (d <= -LAKE_SHELF_M) {
        grid.set(i, j, Math.max(LAKE_BED_M, LAKE.shore + LAKE_BED_SLOPE * (d + LAKE_SHELF_M)));
      } else {
        const h = grid.get(i, j);
        grid.set(i, j, coneClamp(h, LAKE.shore, d, SHELF_M, BANK_REACH_M, BANK_CONE));
      }
    },
  );
}

/** Profile steps (2 m) at the head of a river that lie on one level. */
const SPRING_STEPS = 6;

/** The bank level of a river from the finished land: the lower bank, never rising downstream. */
function riverLevel(grid: HeightGrid, river: RiverProfile): number[] {
  const { step } = river.profile;
  const { points, length } = river;
  const count = Math.max(2, Math.ceil(length / step) + 1);
  const fromLake = lakeDistance((points[0] as Point).x, (points[0] as Point).z) < 8;
  let low = fromLake ? LAKE.shore : Infinity;
  const levels: number[] = [];
  for (let k = 0; k < count; k++) {
    const s = Math.min(length, k * step);
    const p = pointAt(points, s);
    const a = pointAt(points, Math.max(0, s - 1));
    const b = pointAt(points, Math.min(length, s + 1));
    const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const out = river.halfWidth(s) + 3;
    const [nx, nz] = [(-(b.z - a.z) / l) * out, ((b.x - a.x) / l) * out];
    const bank = inWindow(p.x, p.z)
      ? 0
      : Math.min(grid.at(p.x + nx, p.z + nz), grid.at(p.x - nx, p.z - nz));
    const atLake = lakeDistance(p.x, p.z) < MOUTH_M;
    low = Math.min(low, atLake ? LAKE.shore : bank);
    levels.push(low);
  }
  // Rivers into the lake never undercut it; a fall is spread upstream, never steeper than a brook.
  const floor = river.intoLake ? LAKE.shore : -Infinity;
  const start = levels[0] as number;
  const calm = river.intoLake && start - LAKE.shore < 2;
  return gradeLimitBelow(
    levels.map((at, k) => {
      // The first metres are level with the pool the river springs from.
      const level = Math.min(at, levels[Math.min(levels.length - 1, SPRING_STEPS)] as number);
      // A calm river falls evenly all the way instead of standing still and dropping at its mouth.
      const even = calm ? lerp(start, LAKE.shore, clamp01((k * step) / (length - 30))) : Infinity;
      return Math.max(Math.min(level, even), floor);
    }),
    step,
    RIVER_FALL,
  );
}

function settleRiver(grid: HeightGrid, river: RiverProfile, seed: number): void {
  const reach = river.halfWidth(river.length) + SHELF_M + RIVER_REACH_M;
  alongside(grid, river.points, reach, (i, j, x, z, distance, s) => {
    if (inWindow(x, z)) return;
    const lake = lakeDistance(x, z);
    if (lake < SHELF_M && (river.intoLake || s < reach)) return; // the shore of the lake stays
    const level = profileAt(river.profile, s);
    const half = river.halfWidth(s);
    if (distance <= half - 4.5 && worldDistances().roads.at(x, z) > BRIDGE_M) {
      grid.set(i, j, level - RIVER_BED_M);
      return;
    }
    // Inside the rim the river fills a notch between steep walls.
    const notch = smoothstep((rimDepth(x, z, seed) + 8) / 10);
    const core = half + lerp(SHELF_M, 3, notch);
    const cone = lerp(BANK_CONE, NOTCH_WALL, notch);
    const width = lerp(BANK_REACH_M, RIVER_REACH_M, smoothstep((s - river.gorge) / 40));
    grid.set(i, j, coneClamp(grid.get(i, j), level, distance, core, half + width, cone));
  });
}

interface SettledPool {
  /** Samples of the shelf (`i + j * n`) and of the blend around it with their distance to the water. */
  distance: Map<number, number>;
}

/** Distances of the samples around a body of water given by its cells. */
function samplesAround(grid: HeightGrid, cells: readonly Point[], reach: number): SettledPool {
  const distance = new Map<number, number>();
  const n = Math.ceil(reach / HEIGHT_SPACING_M);
  for (const cell of cells) {
    const ci = Math.round(cell.x / HEIGHT_SPACING_M);
    const cj = Math.round(cell.z / HEIGHT_SPACING_M);
    for (let j = Math.max(0, cj - n); j <= Math.min(grid.n - 1, cj + n); j++) {
      for (let i = Math.max(0, ci - n); i <= Math.min(grid.n - 1, ci + n); i++) {
        const d = Math.hypot(i * HEIGHT_SPACING_M - cell.x, j * HEIGHT_SPACING_M - cell.z);
        if (d > reach) continue;
        const key = j * grid.n + i;
        const old = distance.get(key);
        if (old === undefined || d < old) distance.set(key, d);
      }
    }
  }
  return { distance };
}

const POOL_REACH_M = 22;

/** One level per pool; the banks of a river stay the river's. */
function settlePools(
  grid: HeightGrid,
  bodies: readonly (readonly Point[])[],
  rivers: readonly RiverProfile[],
  fixed?: number,
): void {
  const around = bodies.map((cells) => samplesAround(grid, cells, POOL_REACH_M));
  const group = around.map((_, k) => k);
  const root = (k: number): number => {
    while (group[k] !== k) k = group[k] as number;
    return k;
  };
  // The nearest pool owns a sample; two pools with one sample close to both are one water.
  const owner = new Map<number, number>();
  around.forEach(({ distance }, k) => {
    for (const [key, d] of distance) {
      if (d > SHELF_M) continue;
      const other = owner.get(key);
      const old = other === undefined ? Infinity : (around[other]?.distance.get(key) as number);
      if (other !== undefined && Math.max(d, old) < SHELF_M / 2) group[root(k)] = root(other);
      if (d < old) owner.set(key, k);
    }
  });
  const river = (key: number): number | null => {
    const [x, z] = [(key % grid.n) * HEIGHT_SPACING_M, Math.floor(key / grid.n) * HEIGHT_SPACING_M];
    for (const entry of rivers) {
      const { distance, s } = nearestOnPolyline(entry.points, x, z);
      if (distance <= entry.halfWidth(s) + SHELF_M) return profileAt(entry.profile, s);
    }
    return null;
  };
  const level = new Map<number, number>();
  const shelf = new Map<number, number[]>();
  for (const [key, k] of owner) {
    const id = root(k);
    const list = shelf.get(id) ?? [];
    list.push(grid.h[key] as number);
    shelf.set(id, list);
  }
  for (const [id, list] of shelf) {
    list.sort((a, b) => a - b);
    // The lowest bank carries the water; the deepest hollows are the bed, not the bank.
    level.set(id, fixed ?? (list[Math.floor(list.length * 0.35)] as number));
  }
  const best = new Map<number, { d: number; target: number }>();
  around.forEach(({ distance }, k) => {
    const target = level.get(root(k)) as number;
    for (const [key, d] of distance) {
      const old = best.get(key);
      if (!old || d < old.d) best.set(key, { d, target });
    }
  });
  for (const [key, { d, target }] of best) {
    const h = grid.h[key] as number;
    if (river(key) !== null) continue;
    grid.h[key] = coneClamp(h, target, d, SHELF_M, POOL_REACH_M, BANK_CONE);
  }
}

/** Road beds: where the water bent the land too steep for a road, the road is graded again. */
function settleRoads(grid: HeightGrid, rivers: readonly RiverProfile[]): void {
  for (const road of ROADS) {
    const step = 2;
    const raw = sampleAlong(road.points, step, (p) => grid.at(p.x, p.z));
    if (road.crossing === 'bridge') {
      // The deck lies on the banks, not on the bed.
      raw.forEach((_, k) => {
        const p = pointAt(road.points, k * step);
        for (const river of rivers) {
          const { distance, s } = nearestOnPolyline(river.points, p.x, p.z);
          if (distance < river.halfWidth(s) + 2) raw[k] = profileAt(river.profile, s);
        }
      });
    }
    const values = gradeLimitBelow(raw, step, ROAD_BED_GRADE);
    const cut = values.map((value, k) => (raw[k] as number) - value > 0.005);
    if (!cut.some(Boolean)) continue;
    const length = polylineLength(road.points);
    alongside(grid, road.points, ROAD_BED_REACH_M, (i, j, x, z, distance, s) => {
      if (inWindow(x, z) || lakeDistance(x, z) < SHELF_M) return;
      const k = Math.round(Math.min(s, length) / step);
      let near = 0;
      for (let m = Math.max(0, k - 12); m <= Math.min(cut.length - 1, k + 12); m++) {
        if (cut[m]) near = Math.max(near, 1 - Math.abs(m - k) / 13);
      }
      if (near === 0) return;
      const h = grid.get(i, j);
      const target = profileAt({ step, values }, s);
      const bed = coneClamp(h, target, distance, ROAD_BED_CORE_M, ROAD_BED_REACH_M, BANK_CONE);
      // Only down: raised, the end of one road would lift the road it joins.
      grid.set(i, j, lerp(h, Math.min(h, bed), clamp01(near * 2)));
    });
  }
}

/** Islet, stone ford and piers: fixed levels in the open water. */
function settleLakePlaces(grid: HeightGrid): void {
  alongside(grid, STAG_FORD.points, STAG_FORD.halfWidth + BED_REACH_M, (i, j, x, z, distance) => {
    const d = lakeDistance(x, z);
    if (d >= -1) return;
    const core = STAG_FORD.halfWidth + 2.5;
    const bed = lerp(LAKE.shore, STAG_FORD.height, clamp01((-d - 1) / 3));
    grid.set(i, j, Math.max(grid.get(i, j), bed - LAKE_BED_SLOPE * Math.max(0, distance - core)));
  });
  for (const { a, b, height } of PIERS) {
    alongside(grid, [a, b], BED_REACH_M, (i, j, x, z, distance) => {
      if (lakeDistance(x, z) > -3) return; // the pier rises from the shore
      if (distance <= 4.5) grid.set(i, j, height);
      else grid.set(i, j, Math.max(grid.get(i, j), height - LAKE_BED_SLOPE * (distance - 4.5)));
    });
  }
  const { x: cx, z: cz } = STAG_ISLE;
  const reach = STAG_ISLE.r + BED_REACH_M;
  grid.forBox(cx - reach, cz - reach, cx + reach, cz + reach, (i, j, x, z) => {
    const r = Math.hypot(x - cx, z - cz);
    const land =
      r <= STAG_ISLE.top
        ? STAG_ISLE.height
        : lerp(
            STAG_ISLE.height,
            LAKE.shore,
            clamp01((r - STAG_ISLE.top) / (STAG_ISLE.beach - STAG_ISLE.top)),
          ) -
          LAKE_BED_SLOPE * Math.max(0, r - STAG_ISLE.r);
    grid.set(i, j, Math.max(grid.get(i, j), land));
  });
}

/** Cells (0.5 m) of an elliptic pool. */
function ellipseCells({ x, z, rx, rz }: { x: number; z: number; rx: number; rz: number }): Point[] {
  const cells: Point[] = [];
  for (let cz = z - rz + 0.25; cz < z + rz; cz += 0.5) {
    for (let cx = x - rx + 0.25; cx < x + rx; cx += 0.5) {
      if (Math.hypot((cx - x) / rx, (cz - z) / rz) < 1) cells.push({ x: cx, z: cz });
    }
  }
  return cells;
}

/** The banks of the pool of Bílá stužka blend into the land up to here (m). */
const RIBBON_BANK_M = 14;

/** Cells of the pool of Bílá stužka and of its outlet. */
function ribbonCells(): Point[] {
  const { points, halfWidth } = RIBBON_OUTLET;
  const cells = ellipseCells(RIBBON_POOL);
  for (let z = points[0].z - halfWidth + 0.25; z < points[0].z + halfWidth; z += 0.5) {
    for (let x = points[0].x + 0.25; x < points[1].x; x += 0.5) cells.push({ x, z });
  }
  return cells;
}

/**
 * The glen of Bílá stužka: level where the pool once lay, and bent over a few metres to the pool of today. Behind `cliff` that bends nothing,
 * or the wall would step back from the falling water.
 */
function settleRibbon(grid: HeightGrid, level: number): void {
  settlePools(grid, [ellipseCells(RIBBON_GLEN)], [], level);
  for (const [key, d] of samplesAround(grid, ribbonCells(), RIBBON_BANK_M).distance) {
    if ((key % grid.n) * HEIGHT_SPACING_M >= RIBBON_POOL.cliff) continue;
    grid.h[key] = coneClamp(grid.h[key] as number, level, d, 3, RIBBON_BANK_M, BANK_CONE);
  }
}

const SETTLE_ROUNDS = 4;

/** Bends the finished land to its waters (see the head of this file). Mutates the grid. */
export function settleWaters(
  grid: HeightGrid,
  carved: readonly RiverProfile[],
  seed: number,
): SettledWaters {
  settleLake(grid);
  const rivers = carved.map((river) => ({
    ...river,
    profile: { step: river.profile.step, values: riverLevel(grid, river) },
  }));
  for (const river of rivers) settleRiver(grid, river, seed);
  const pools = marshPools(seed, grid, rivers);
  const bodies = [...pools.map((pool) => pool.cells), ellipseCells(CHAPEL_POOL)];
  const bystrina = rivers.find(({ id }) => id === 'bystrina') as RiverProfile;
  // Roads bend the banks and each other, the banks bend the roads: a few rounds settle them all.
  for (let round = 0; round < SETTLE_ROUNDS; round++) {
    for (const river of rivers) settleRiver(grid, river, seed);
    settleRibbon(grid, bystrina.profile.values[0] as number);
    settlePools(grid, bodies, rivers);
    settleRoads(grid, rivers);
  }
  for (const river of rivers) settleRiver(grid, river, seed);
  settleLake(grid);
  settleLakePlaces(grid);
  if (rivers.length !== RIVERS.length) throw new Error('map-gen: a river got lost');
  return { rivers, pools };
}
