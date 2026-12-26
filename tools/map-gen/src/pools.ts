/**
 * The pools of Mlžná blata as connected bodies of water (M4.17 §2 W6): the painter fills their cells, the
 * heights give each of them one shore level. A pool the organic border of the marsh would
 * cut off in steps, or one on a hillside, is left out as a whole (its hollow stays, a patch of mud).
 */
import { nearestOnPolyline, smoothstep } from './canvas';
import {
  marshPoolNoise,
  MARSH_POOL_WATER,
  rimDepth,
  type HeightGrid,
  type RiverProfile,
} from './height-grid';
import { rect, type Point } from './layout';
import { hashInts, valueNoise } from './random';
import { warpedBiomeAt, worldDistances } from './regions';

/** One pool: the centres of its nav cells (0.5 m). */
export interface Pool {
  readonly cells: readonly Point[];
}

/** Where pools may lie (the marsh and the belt its organic border reaches). */
const POOL_RECT = rect(0, 430, 364, 800);
/**
 * The painter of M6.2 cut the pools off straight at these lines. They end round before them now (nothing beyond
 * may turn to water: it was open land), before the foot of the world rim and beside a river.
 */
const MARSH_END = { x: 340, z: 760 } as const;
const END_BLEND_M = 18;
const CELL_M = 0.5;
/** Pools keep this far from roads and trails, and from towns, stones, landmarks and mob areas (m). */
const POOL_ROAD_M = 9;
const POOL_KEEP_M = 4;
/** ... and end there in little bays, not on a straight line. */
const SHORE_BLEND_M = 5;
/** Smallest pool (cells): a few drops between two features are no pool. */
const MIN_POOL_CELLS = 160;
/** Share of a hollow that may lie outside the marsh before the whole pool is given up. */
const MAX_CUT_SHARE = 0.02;

/** A pool lies in a hollow: over more fall than this along its banks (m) it would need a dam. */
const MAX_BANK_FALL_M = 2.3;

/** `grid` = the land with its lake and rivers settled, `rivers` with the level of their banks. */
export function marshPools(
  seed: number,
  grid: HeightGrid,
  rivers: readonly RiverProfile[],
): Pool[] {
  const { roads, keep } = worldDistances();
  const cols = (POOL_RECT.x1 - POOL_RECT.x0) / CELL_M;
  const rows = (POOL_RECT.z1 - POOL_RECT.z0) / CELL_M;
  const DRY = 0;
  const WET = 1;
  const OUTSIDE = 2;
  const state = new Uint8Array(cols * rows);
  const at = (index: number): Point => ({
    x: POOL_RECT.x0 + ((index % cols) + 0.5) * CELL_M,
    z: POOL_RECT.z0 + (Math.floor(index / cols) + 0.5) * CELL_M,
  });
  /** Distance to the nearest edge of a river: a pool keeps a bank of its own, or it could not lie level. */
  const toRiver = (x: number, z: number) => {
    let best = Infinity;
    for (const river of rivers) {
      const { distance, s } = nearestOnPolyline(river.points, x, z);
      best = Math.min(best, distance - river.halfWidth(s));
    }
    return best;
  };
  for (let index = 0; index < state.length; index++) {
    const { x, z } = at(index);
    if (x > MARSH_END.x || z > MARSH_END.z) continue;
    if (marshPoolNoise(seed, x, z) <= MARSH_POOL_WATER) continue;
    const bay = 6 * valueNoise(hashInts(seed, 525), x, z, 9);
    const end = Math.max(
      smoothstep((x - MARSH_END.x) / END_BLEND_M + 1),
      smoothstep((z - MARSH_END.z) / END_BLEND_M + 1),
      // Its bays stay dry: the water would lie at the edge of the world.
      smoothstep((rimDepth(x, z, seed, true) + 12) / 10),
      1 - smoothstep((toRiver(x, z) - 9) / 9),
      1 - smoothstep((roads.at(x, z) - POOL_ROAD_M - bay) / SHORE_BLEND_M),
      1 - smoothstep((keep.at(x, z) - POOL_KEEP_M - bay) / SHORE_BLEND_M),
    );
    if (marshPoolNoise(seed, x, z) - 0.36 * end <= MARSH_POOL_WATER) continue;
    // The biome grid of the map: one value per 8 m block.
    const block = (v: number) => Math.floor(v / 8) * 8 + 0.25;
    const inside = warpedBiomeAt(block(x), block(z), seed) === 'marsh';
    state[index] = inside ? WET : OUTSIDE;
  }
  const seen = new Uint8Array(state.length);
  const pools: Pool[] = [];
  for (let start = 0; start < state.length; start++) {
    if (state[start] === DRY || seen[start]) continue;
    const body = [start];
    seen[start] = 1;
    let outside = 0;
    for (let k = 0; k < body.length; k++) {
      const index = body[k] as number;
      if (state[index] === OUTSIDE) outside++;
      const col = index % cols;
      for (const next of [
        col > 0 ? index - 1 : -1,
        col < cols - 1 ? index + 1 : -1,
        index - cols,
        index + cols,
      ]) {
        if (next < 0 || next >= state.length || seen[next] || state[next] === DRY) continue;
        seen[next] = 1;
        body.push(next);
      }
    }
    if (outside > body.length * MAX_CUT_SHARE) continue;
    const cells = body.filter((index) => state[index] === WET).map(at);
    if (cells.length < MIN_POOL_CELLS) continue;
    const heights = cells.map(({ x, z }) => grid.at(x, z));
    if (Math.max(...heights) - Math.min(...heights) > MAX_BANK_FALL_M) continue;
    pools.push({ cells });
  }
  return pools;
}
