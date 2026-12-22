/**
 * M6.2 round 2 rock relief (docs/milestones/M6.2.md §10.2, ADR 0039 addendum): the height field
 * (4 m spacing) draws mountains and cliffs as smooth clay cones. On STEEP, unwalkable ground only
 * the client reshapes the relief into rock forms:
 *
 * 1. a domain warp (~8 m plus ~2.5 m crags) so silhouettes are never radial: the field is sampled
 *    at `p + weight · warp(p)` (an exact warp, it never digs below the valley floor);
 * 2. terraces: ledges every `TERRACE_M` metres (a smoothstep riser in the middle of each step,
 *    offset by low noise so the ledges tilt), mixed in at `TERRACE_MIX`.
 *
 * The weight comes from the slope of the raw field (smoothstep over `SLOPE_RANGE`), blurred, then
 * cleared near water, fords, walkways, the zone edge (the mountain ring continues there) and
 * waterfalls, so shores and roads keep exactly their heights. With the zone's collision grid (the
 * client's copy of the server nav grid) every field quad that contains a walkable cell gets weight
 * 0 on all four corners and the weight fades in over `WALK_CLEAR_M` of blocked ground, so walkable
 * ground is drawn at exactly the raw field height (figures never stand on a cliff face the server
 * treats as flat ground; review fix after round 4). Server and simulation never see heights
 * (ADR 0039): this is presentation only, like the cosmetic noise. Pure and deterministic (integer
 * hash noise); tested.
 */
import type { DecodedHeightField, GroundType, MapProp } from '@ronnage/content-schema';
import { heightFieldAt } from '@ronnage/content-schema';
import type { CollisionGrid } from '@ronnage/shared';
import { valueNoise, type GroundField } from './ground-palette';

/** Slope (rise per metre) where the relief starts and where it is complete. */
export const SLOPE_RANGE: readonly [number, number] = [0.72, 1.15];
/** Height of one ledge step (m). */
export const TERRACE_M = 9;
/**
 * Share of the terraced height mixed into the warped relief at full weight. Round 3: 0.45 (was
 * 0.7) with the step height varying ±`TERRACE_JITTER` over ~120 m, so cliffs stop reading as a
 * layered cake of perfectly level shelves. Round 4: 0.3.
 */
export const TERRACE_MIX = 0.3;
export const TERRACE_JITTER = 0.3;
/** Domain warp amplitudes (m) and cell sizes (m) of its two octaves. */
const WARP_M = 12;
const WARP_CELL_M = 46;
// Round 4: 7 (was 4): chipped silhouettes; TERRACE_MIX 0.3 (was 0.45).
const CRAG_M = 7;
const CRAG_CELL_M = 15;
/** Clearances (m) around water and walkways, from the zone edge and around waterfalls. */
const WATER_CLEAR_M: readonly [number, number] = [5, 12];
const EDGE_CLEAR_M: readonly [number, number] = [6, 18];
const FALL_CLEAR_M: readonly [number, number] = [16, 34];
/**
 * Fade-in (m of blocked ground, from the nearest field vertex of a quad with a walkable cell):
 * the corners of such quads stay at 0, the next vertex ring (4 m) gets a small share.
 */
export const WALK_CLEAR_M: readonly [number, number] = [2, 12];
/** Ground types that keep their exact heights (shores, crossings, roads). */
const KEEP_TYPES: ReadonlySet<GroundType> = new Set([
  'water',
  'ford',
  'bridge',
  'boardwalk',
  'dirt',
  'cobble',
  'sand',
]);

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

/** Chamfer distance (vertex cells) to the nearest 0 of `distance`, in place (two passes). */
function chamfer(distance: Float32Array, cols: number, rows: number): void {
  const diag = Math.SQRT2;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const k = j * cols + i;
      let d = distance[k] as number;
      if (i > 0) d = Math.min(d, (distance[k - 1] as number) + 1);
      if (j > 0) {
        d = Math.min(d, (distance[k - cols] as number) + 1);
        if (i > 0) d = Math.min(d, (distance[k - cols - 1] as number) + diag);
        if (i < cols - 1) d = Math.min(d, (distance[k - cols + 1] as number) + diag);
      }
      distance[k] = d;
    }
  }
  for (let j = rows - 1; j >= 0; j--) {
    for (let i = cols - 1; i >= 0; i--) {
      const k = j * cols + i;
      let d = distance[k] as number;
      if (i < cols - 1) d = Math.min(d, (distance[k + 1] as number) + 1);
      if (j < rows - 1) {
        d = Math.min(d, (distance[k + cols] as number) + 1);
        if (i < cols - 1) d = Math.min(d, (distance[k + cols + 1] as number) + diag);
        if (i > 0) d = Math.min(d, (distance[k + cols - 1] as number) + diag);
      }
      distance[k] = d;
    }
  }
}

/**
 * Distance (vertex cells) of every field vertex to the nearest corner of a field quad that holds a
 * walkable collision cell (0 on those corners). A 0.5 m cell never straddles a 4 m quad, so the
 * bilinear weight is exactly 0 everywhere inside such a quad. Pure.
 */
function walkableDistance(
  cols: number,
  rows: number,
  spacing: number,
  collision: CollisionGrid,
): Float32Array {
  const distance = new Float32Array(cols * rows).fill(1e6);
  const { cellSize, blocked } = collision;
  for (let row = 0; row < collision.rows; row++) {
    const j0 = Math.min(Math.floor(((row + 0.5) * cellSize) / spacing), rows - 2);
    if (j0 < 0) continue;
    for (let col = 0; col < collision.cols; col++) {
      if (blocked[row * collision.cols + col]) continue;
      const i0 = Math.min(Math.floor(((col + 0.5) * cellSize) / spacing), cols - 2);
      if (i0 < 0) continue;
      const k = j0 * cols + i0;
      distance[k] = 0;
      distance[k + 1] = 0;
      distance[k + cols] = 0;
      distance[k + cols + 1] = 0;
    }
  }
  chamfer(distance, cols, rows);
  return distance;
}

/** Relief weight per field vertex (0 = untouched, 1 = full rock relief). */
export interface ReliefWeights {
  readonly cols: number;
  readonly rows: number;
  readonly spacing: number;
  readonly weights: Float32Array;
}

/**
 * Weights of the rock relief on the field's own vertex grid: slope of the raw field blurred twice
 * (3 × 3), then cleared near kept ground types, the zone edge, waterfall props and (with
 * `collision`) every walkable cell. Pure.
 */
export function reliefWeights(
  field: DecodedHeightField,
  ground: GroundField,
  props: readonly MapProp[],
  collision: CollisionGrid | null = null,
): ReliefWeights {
  const { cols, rows, spacing, heights } = field;
  const weights = new Float32Array(cols * rows);
  const at = (i: number, j: number) =>
    heights[Math.min(Math.max(j, 0), rows - 1) * cols + Math.min(Math.max(i, 0), cols - 1)] ?? 0;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const gx = (at(i + 1, j) - at(i - 1, j)) / (2 * spacing);
      const gz = (at(i, j + 1) - at(i, j - 1)) / (2 * spacing);
      weights[j * cols + i] = smoothstep(SLOPE_RANGE[0], SLOPE_RANGE[1], Math.hypot(gx, gz));
    }
  }
  // Distance (field cells, chamfer) to the nearest vertex touching kept ground.
  const keep = new Uint8Array(ground.palette.length);
  ground.palette.forEach((type, p) => {
    keep[p] = KEEP_TYPES.has(type) ? 1 : 0;
  });
  const distance = new Float32Array(cols * rows).fill(1e6);
  const per = Math.max(1, Math.round(spacing / ground.cellSize));
  for (let row = 0; row < ground.rows; row++) {
    for (let col = 0; col < ground.cols; col++) {
      if (!keep[ground.cells[row * ground.cols + col] as number]) continue;
      const i = Math.min(Math.round(col / per), cols - 1);
      const j = Math.min(Math.round(row / per), rows - 1);
      distance[j * cols + i] = 0;
    }
  }
  chamfer(distance, cols, rows);
  const walk = collision ? walkableDistance(cols, rows, spacing, collision) : null;
  // Two 3 × 3 box blurs: no hard seams where the relief starts.
  const scratch = new Float32Array(weights.length);
  for (let pass = 0; pass < 2; pass++) {
    scratch.set(weights);
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        let sum = 0;
        let n = 0;
        for (let dz = -1; dz <= 1; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            const ii = i + dx;
            const jj = j + dz;
            if (ii < 0 || jj < 0 || ii >= cols || jj >= rows) continue;
            sum += scratch[jj * cols + ii] as number;
            n++;
          }
        }
        weights[j * cols + i] = sum / n;
      }
    }
  }
  const widthM = (cols - 1) * spacing;
  const depthM = (rows - 1) * spacing;
  const falls = props.filter((prop) => prop.model === 'waterfall');
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const k = j * cols + i;
      let w = weights[k] as number;
      if (w <= 0) continue;
      // (after the blur: shores, roads, the edge, falls and walkable ground stay exactly untouched)
      const x = i * spacing;
      const z = j * spacing;
      w *= smoothstep(WATER_CLEAR_M[0], WATER_CLEAR_M[1], (distance[k] as number) * spacing);
      w *= smoothstep(EDGE_CLEAR_M[0], EDGE_CLEAR_M[1], Math.min(x, z, widthM - x, depthM - z));
      for (const fall of falls) {
        w *= smoothstep(FALL_CLEAR_M[0], FALL_CLEAR_M[1], Math.hypot(x - fall.x, z - fall.z));
      }
      if (walk) w *= smoothstep(WALK_CLEAR_M[0], WALK_CLEAR_M[1], (walk[k] as number) * spacing);
      weights[k] = w;
    }
  }
  return { cols, rows, spacing, weights };
}

/** Bilinear relief weight at a world point (0 outside the field). Pure. */
export function reliefWeightAt(relief: ReliefWeights, x: number, z: number): number {
  const fx = x / relief.spacing;
  const fz = z / relief.spacing;
  if (!(fx >= 0 && fz >= 0 && fx <= relief.cols - 1 && fz <= relief.rows - 1)) return 0;
  const i0 = Math.min(Math.floor(fx), relief.cols - 2);
  const j0 = Math.min(Math.floor(fz), relief.rows - 2);
  const tx = fx - i0;
  const tz = fz - j0;
  const w = relief.weights;
  const k = j0 * relief.cols + i0;
  const top = (w[k] as number) * (1 - tx) + (w[k + 1] as number) * tx;
  const bottom =
    (w[k + relief.cols] as number) * (1 - tx) + (w[k + relief.cols + 1] as number) * tx;
  return top * (1 - tz) + bottom * tz;
}

/** Terraced height: ledges every `step` metres with a riser in the middle of each step. Pure. */
export function terraced(h: number, step: number, offset: number): number {
  const q = (h + offset) / step;
  const floor = Math.floor(q);
  return (floor + smoothstep(0.35, 0.65, q - floor)) * step - offset;
}

/**
 * The relief field: raw field heights reshaped into rock forms where `reliefWeightAt` > 0, the
 * raw field elsewhere (allocation-free). Pure.
 */
export function createReliefFieldAt(
  field: DecodedHeightField,
  relief: ReliefWeights,
): (x: number, z: number) => number {
  return (x, z) => {
    const w = reliefWeightAt(relief, x, z);
    if (w < 0.001) return heightFieldAt(field, x, z);
    const wx =
      (valueNoise(x / WARP_CELL_M, z / WARP_CELL_M, 501) - 0.5) * 2 * WARP_M +
      (valueNoise(x / CRAG_CELL_M, z / CRAG_CELL_M, 503) - 0.5) * 2 * CRAG_M;
    const wz =
      (valueNoise(x / WARP_CELL_M + 31.7, z / WARP_CELL_M, 502) - 0.5) * 2 * WARP_M +
      (valueNoise(x / CRAG_CELL_M, z / CRAG_CELL_M + 17.3, 504) - 0.5) * 2 * CRAG_M;
    const h = heightFieldAt(field, x + wx * w, z + wz * w);
    const period = TERRACE_M * (1 + (valueNoise(x / 120, z / 120, 506) - 0.5) * 2 * TERRACE_JITTER);
    const offset = (valueNoise(x / 34, z / 34, 505) - 0.5) * period * 0.8;
    return h + (terraced(h, period, offset) - h) * TERRACE_MIX * w;
  };
}
