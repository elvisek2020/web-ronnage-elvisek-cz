/**
 * M6.3 sea field (docs/milestones/M6.3.md §3.4): which water of the zone is the open sea, how far it
 * is from the shore and what kind of shore that is. Per vertex of the ground grid:
 * - `weight` 1 on the sea, fading to 0 up a river mouth (rivers and lakes keep the M6.2 water);
 * - `distance` to the nearest land (m, capped at `SEA_SHORE_CAP_M`);
 * - `beach` 1 where that land is a natural shore (surf rolls in), 0 at quays, piers and rock.
 * Built once per scene from the ground grid, only for the rows of the sea. Pure (tested).
 */
import type { GroundType } from '@ronnage/content-schema';
import type { GroundField } from './ground-palette';

/** A run of open water along the southern zone edge (m along x). */
export interface SeaOpening {
  readonly side: 's';
  readonly from: number;
  readonly to: number;
}

/** Shorter runs are a river mouth, not a sea (m). */
export const MIN_OPENING_M = 64;

/** Runs of ≥ `MIN_OPENING_M` water in the last ground row. Empty for a map without a sea. Pure. */
export function zoneOpenings(ground: GroundField): SeaOpening[] {
  const { cols, rows, cellSize, palette, cells } = ground;
  const water = palette.indexOf('water');
  const openings: SeaOpening[] = [];
  if (water < 0) return openings;
  let start = -1;
  for (let col = 0; col <= cols; col++) {
    const wet = col < cols && cells[(rows - 1) * cols + col] === water;
    if (wet && start < 0) start = col;
    if (wet || start < 0) continue;
    if ((col - start) * cellSize >= MIN_OPENING_M) {
      openings.push({ side: 's', from: start * cellSize, to: col * cellSize });
    }
    start = -1;
  }
  return openings;
}

/** P1: a side of the zone with a shorter run of water is a bay, not the open sea (m). */
export const MIN_SIDE_M = 256;

/**
 * P1: the open sea to the west and to the east. `fromZ` = from this z to the southern edge both side edges of the zone are water; null while
 * the sea is open to the south only. Pure.
 */
export interface SeaSides {
  readonly fromZ: number;
}
export function seaSidesOf(ground: GroundField): SeaSides | null {
  const { cols, rows, cellSize, palette, cells } = ground;
  const water = palette.indexOf('water');
  if (water < 0) return null;
  let row = rows;
  while (row > 0 && cells[(row - 1) * cols] === water && cells[row * cols - 1] === water) row--;
  return (rows - row) * cellSize >= MIN_SIDE_M ? { fromZ: row * cellSize } : null;
}

/** Shore distance (m) from which the sea counts as open. */
export const SEA_SHORE_CAP_M = 64;
/** Water this far from every shore (m), connected to an opening, is the core of the sea. */
const CORE_M = 9;
/** The sea reaches this far back from its core (m; beaches), then fades up the river mouths. */
const GROW_FULL_M = 15;
const GROW_FADE_M = 45;
/** Land with a natural waterline (surf); every other ground is a built or rocky edge. */
export const BEACH_TYPES: ReadonlySet<GroundType> = new Set([
  'sand',
  'grass',
  'salt',
  'mud',
  'field',
  'tideflat',
  'gully',
]);

/** Attributes of a sea vertex: weight, shore distance (m), beach share. */
export interface SeaField {
  /** Vertex columns (ground cols + 1) and the first vertex row stored. */
  readonly stride: number;
  readonly row0: number;
  readonly rows: number;
  readonly cellSize: number;
  /** The openings of the zone edge the sea was found through. */
  readonly openings: readonly SeaOpening[];
  readonly weight: Float32Array;
  readonly distance: Float32Array;
  readonly beach: Float32Array;
}

/** Sea field of a ground grid; null for a zone without openings. */
export function createSeaField(
  ground: GroundField,
  openings: readonly SeaOpening[],
): SeaField | null {
  if (openings.length === 0) return null;
  const { cols, rows, cellSize, palette, cells } = ground;
  const water = palette.indexOf('water');
  const stride = cols + 1;
  // Rows of the sea: up from the southern edge while a row still has a run of open water.
  const run = Math.ceil((2 * CORE_M) / cellSize);
  let row0 = rows;
  for (let row = rows - 1; row >= 0; row--) {
    let length = 0;
    let open = false;
    for (let col = 0; col < cols && !open; col++) {
      length = cells[row * cols + col] === water ? length + 1 : 0;
      open = length >= run;
    }
    if (!open) break;
    row0 = row;
  }
  row0 = Math.max(0, row0 - Math.ceil((GROW_FULL_M + GROW_FADE_M) / cellSize));
  const count = stride * (rows + 1 - row0);
  const at = (ix: number, iz: number) => (iz - row0) * stride + ix;
  const distance = new Float32Array(count);
  const beach = new Float32Array(count);
  const type = (col: number, row: number): number =>
    col < 0 || row < 0 || col >= cols || row >= rows ? water : (cells[row * cols + col] as number);
  // Breakers reach rocks too, at half their strength; quays and piers stand in calm water.
  const natural = palette.map((entry) =>
    BEACH_TYPES.has(entry) ? 1 : entry === 'rock' ? 0.48 : 0,
  );
  for (let iz = row0; iz <= rows; iz++) {
    for (let ix = 0; ix <= cols; ix++) {
      let land = 0;
      let soft = 0;
      for (let k = 0; k < 4; k++) {
        const p = type(ix - 1 + (k & 1), iz - 1 + (k >> 1));
        if (p === water) continue;
        land++;
        soft += natural[p] ?? 0;
      }
      const i = at(ix, iz);
      distance[i] = land > 0 ? 0 : 1e6;
      beach[i] = land > 0 ? soft / land : 0;
    }
  }
  // Chamfer distance (cells); every vertex inherits the shore kind of its nearest land.
  const relax = (i: number, j: number, step: number) => {
    const candidate = (distance[j] as number) + step;
    if (candidate >= (distance[i] as number)) return;
    distance[i] = candidate;
    beach[i] = beach[j] as number;
  };
  for (let iz = row0; iz <= rows; iz++) {
    for (let ix = 0; ix <= cols; ix++) {
      const i = at(ix, iz);
      if (ix > 0) relax(i, i - 1, 1);
      if (iz === row0) continue;
      relax(i, i - stride, 1);
      if (ix > 0) relax(i, i - stride - 1, Math.SQRT2);
      if (ix < cols) relax(i, i - stride + 1, Math.SQRT2);
    }
  }
  for (let iz = rows; iz >= row0; iz--) {
    for (let ix = cols; ix >= 0; ix--) {
      const i = at(ix, iz);
      if (ix < cols) relax(i, i + 1, 1);
      if (iz === rows) continue;
      relax(i, i + stride, 1);
      if (ix < cols) relax(i, i + stride + 1, Math.SQRT2);
      if (ix > 0) relax(i, i + stride - 1, Math.SQRT2);
    }
  }
  // The core connected to an opening, then breadth-first back to the shores and up the rivers.
  const steps = new Int32Array(count).fill(-1);
  const queue = new Int32Array(count);
  let tail = 0;
  const core = CORE_M / cellSize;
  for (const { from, to } of openings) {
    for (let ix = Math.ceil(from / cellSize); ix <= Math.floor(to / cellSize); ix++) {
      const i = at(ix, rows);
      if ((distance[i] as number) < core || steps[i] !== -1) continue;
      steps[i] = 0;
      queue[tail++] = i;
    }
  }
  const spread = (allowed: (j: number) => boolean, value: (i: number) => number, from: number) => {
    for (let head = from; head < tail; head++) {
      const i = queue[head] as number;
      const ix = i % stride;
      const next = value(i);
      const visit = (j: number) => {
        if (steps[j] !== -1 || !allowed(j)) return;
        steps[j] = next;
        queue[tail++] = j;
      };
      if (ix > 0) visit(i - 1);
      if (ix < cols) visit(i + 1);
      if (i >= stride) visit(i - stride);
      if (i + stride < count) visit(i + stride);
    }
  };
  spread(
    (j) => (distance[j] as number) >= core,
    () => 0,
    0,
  );
  const limit = Math.ceil((GROW_FULL_M + GROW_FADE_M) / cellSize);
  // Land vertices (distance 0) take a weight too (the waterline), but the sea never crosses them.
  spread(
    (j) => (distance[j] as number) > 0,
    (i) => (steps[i] as number) + 1,
    0,
  );
  const weight = new Float32Array(count);
  for (let n = 0; n < tail; n++) {
    const i = queue[n] as number;
    const t = Math.min(
      Math.max(((steps[i] as number) * cellSize - GROW_FULL_M) / GROW_FADE_M, 0),
      1,
    );
    if ((steps[i] as number) <= limit) weight[i] = 1 - t * t * (3 - 2 * t);
  }
  // The waterline and the grown rim (two vertices of land) take the weight of the water beside them.
  for (let pass = 0; pass < 3; pass++) {
    const source = weight.slice();
    for (let i = 0; i < count; i++) {
      if ((distance[i] as number) > 0 || (source[i] as number) > 0) continue;
      const ix = i % stride;
      let best = 0;
      if (ix > 0) best = Math.max(best, source[i - 1] as number);
      if (ix < cols) best = Math.max(best, source[i + 1] as number);
      if (i >= stride) best = Math.max(best, source[i - stride] as number);
      if (i + stride < count) best = Math.max(best, source[i + stride] as number);
      weight[i] = best;
    }
  }
  blurBeach(beach, stride, rows + 1 - row0, Math.max(1, Math.round(BEACH_BLUR_M / cellSize)));
  const cap = SEA_SHORE_CAP_M;
  for (let i = 0; i < count; i++) {
    distance[i] = Math.min((distance[i] as number) * cellSize, cap);
  }
  return { stride, row0, rows: rows + 1 - row0, cellSize, openings, weight, distance, beach };
}

/** Surf fades in over this distance (m) where a beach meets a quay or rocks. */
const BEACH_BLUR_M = 7;

/** Box blur of the beach share along both axes, in place (no hard-edged surf between two shores). */
function blurBeach(values: Float32Array, cols: number, rows: number, radius: number): void {
  const line = new Float32Array(Math.max(cols, rows));
  const pass = (start: number, step: number, length: number) => {
    let sum = 0;
    let n = 0;
    for (let k = 0; k < length; k++) line[k] = values[start + k * step] as number;
    for (let k = 0; k < Math.min(radius, length); k++) {
      sum += line[k] as number;
      n++;
    }
    for (let k = 0; k < length; k++) {
      if (k + radius < length) {
        sum += line[k + radius] as number;
        n++;
      }
      if (k - radius - 1 >= 0) {
        sum -= line[k - radius - 1] as number;
        n--;
      }
      values[start + k * step] = sum / n;
    }
  };
  for (let j = 0; j < rows; j++) pass(j * cols, 1, cols);
  for (let i = 0; i < cols; i++) pass(i, cols, rows);
}

/** Sea attributes at ground vertex (ix, iz) into `out` (weight, distance m, beach); 0 outside. */
export function seaVertex(
  field: SeaField,
  ix: number,
  iz: number,
  out: [number, number, number],
): void {
  const row = iz - field.row0;
  if (ix < 0 || row < 0 || ix >= field.stride || row >= field.rows) {
    out[0] = out[1] = out[2] = 0;
    return;
  }
  const i = row * field.stride + ix;
  out[0] = field.weight[i] as number;
  out[1] = field.distance[i] as number;
  out[2] = field.beach[i] as number;
}

/** Level of the sea (m): the water of the edge cells in the middle of the first opening. */
export function seaLevelOf(
  waterLevelAt: (x: number, z: number) => number,
  ground: GroundField,
  openings: readonly SeaOpening[],
): number {
  const first = openings[0];
  if (!first) return Number.NaN;
  const depth = ground.rows * ground.cellSize;
  return waterLevelAt((first.from + first.to) / 2, depth - ground.cellSize / 2);
}

const fields = new WeakMap<GroundField, SeaField | null>();

/** The sea field of a scene's ground, built once (the water layer and the outer sea share it). */
export function seaFieldOf(ground: GroundField): SeaField | null {
  let field = fields.get(ground);
  if (field === undefined) {
    field = createSeaField(ground, zoneOpenings(ground));
    fields.set(ground, field);
  }
  return field;
}
