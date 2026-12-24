/**
 * The generator's grid canvas (M6.2: 2048 × 2048 cells of 0.5 m = 1024 × 1024 m) and small
 * geometry helpers shared by the old valley window (./index.ts) and the new regions (./world.ts).
 * M6.3: a canvas may have more rows than the frozen north block (`new Canvas(ZONE_ROWS)`); the
 * columns are always `COLS`, so a cell of the north has the same index in both.
 */
import {
  GROUND_TYPES,
  MAP_CELL_SIZE_M,
  type Biome,
  type GroundType,
} from '@ronnage/content-schema';
import { BIOMES } from '@ronnage/content-schema';
import { rect, type Point, type Rect } from './layout';
import { VALLEY, WORLD_SIZE_M } from './world-layout';

export const COLS = WORLD_SIZE_M / MAP_CELL_SIZE_M;
export const ROWS = WORLD_SIZE_M / MAP_CELL_SIZE_M;
export const cellCentre = (index: number) => (index + 0.5) * MAP_CELL_SIZE_M;

export const GROUND_INDEX = Object.fromEntries(
  GROUND_TYPES.map((type, index) => [type, index]),
) as Record<GroundType, number>;
export const BIOME_INDEX = Object.fromEntries(
  BIOMES.map((biome, index) => [biome, index]),
) as Record<Biome, number>;

export class Canvas {
  readonly ground: Uint8Array;
  readonly blocked: Uint8Array;
  /** Cells where no random obstacle may go (town, paths + clearance, stream banks, ...). */
  readonly reserved: Uint8Array;
  /** Cells covered by a placed prop (plus margin): natural props never overlap. */
  readonly occupied: Uint8Array;
  /** M6.2: BIOMES index per cell (constant inside every 8 m block). */
  readonly biome: Uint8Array;

  /** `rows` nav rows of 0.5 m (default: the 1024 m north block). */
  constructor(readonly rows: number = ROWS) {
    const cells = COLS * rows;
    this.ground = new Uint8Array(cells);
    this.blocked = new Uint8Array(cells);
    this.reserved = new Uint8Array(cells);
    this.occupied = new Uint8Array(cells);
    this.biome = new Uint8Array(cells);
  }

  /** Calls fn for every cell whose centre lies in the rect. */
  forRect(area: Rect, fn: (index: number, x: number, z: number) => void): void {
    const c0 = Math.max(0, Math.ceil(area.x0 / MAP_CELL_SIZE_M - 0.5));
    const c1 = Math.min(COLS - 1, Math.ceil(area.x1 / MAP_CELL_SIZE_M - 0.5) - 1);
    const r0 = Math.max(0, Math.ceil(area.z0 / MAP_CELL_SIZE_M - 0.5));
    const r1 = Math.min(this.rows - 1, Math.ceil(area.z1 / MAP_CELL_SIZE_M - 0.5) - 1);
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) fn(r * COLS + c, cellCentre(c), cellCentre(r));
    }
  }

  /** Calls fn for every cell whose centre is within `radius` of (x, z). */
  forCircle(
    x: number,
    z: number,
    radius: number,
    fn: (index: number, x: number, z: number) => void,
  ): void {
    this.forRect(rect(x - radius, z - radius, x + radius, z + radius), (index, cx, cz) => {
      const dx = cx - x;
      const dz = cz - z;
      if (dx * dx + dz * dz <= radius * radius) fn(index, cx, cz);
    });
  }

  /** Every cell of the old M4 valley window (0–256 m). */
  forWindow(fn: (index: number, x: number, z: number) => void): void {
    this.forRect(VALLEY, fn);
  }

  forAll(fn: (index: number, x: number, z: number) => void): void {
    this.forRect(rect(0, 0, WORLD_SIZE_M, this.rows * MAP_CELL_SIZE_M), fn);
  }

  paint(area: Rect, ground: GroundType | null, blocked: 0 | 1 | null): void {
    this.forRect(area, (index) => {
      if (ground !== null) this.ground[index] = GROUND_INDEX[ground];
      if (blocked !== null) this.blocked[index] = blocked;
    });
  }

  /** True when every cell of the area is walkable, unreserved and unoccupied. */
  isFree(area: Rect): boolean {
    let free = true;
    this.forRect(area, (index) => {
      if (this.blocked[index] || this.reserved[index] || this.occupied[index]) free = false;
    });
    return free;
  }

  /** Cell index of a point (-1 outside). */
  indexAt(x: number, z: number): number {
    const c = Math.floor(x / MAP_CELL_SIZE_M);
    const r = Math.floor(z / MAP_CELL_SIZE_M);
    if (c < 0 || r < 0 || c >= COLS || r >= this.rows) return -1;
    return r * COLS + c;
  }
}

/** True when the cell centre lies inside the valley window. */
export const inValley = (x: number, z: number) => x < VALLEY.x1 && z < VALLEY.z1;

export function distanceToSegment(px: number, pz: number, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lengthSq = dx * dx + dz * dz;
  const t =
    lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((px - a.x) * dx + (pz - a.z) * dz) / lengthSq));
  const ex = a.x + t * dx - px;
  const ez = a.z + t * dz - pz;
  return Math.sqrt(ex * ex + ez * ez);
}

/** Nearest point of a polyline: distance and arc length of the foot point. */
export function nearestOnPolyline(
  points: readonly Point[],
  px: number,
  pz: number,
): { distance: number; s: number } {
  let best = Infinity;
  let bestS = 0;
  let along = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i] as Point;
    const b = points[i + 1] as Point;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lengthSq = dx * dx + dz * dz;
    const length = Math.sqrt(lengthSq);
    const t =
      lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((px - a.x) * dx + (pz - a.z) * dz) / lengthSq));
    const ex = a.x + t * dx - px;
    const ez = a.z + t * dz - pz;
    const d = Math.sqrt(ex * ex + ez * ez);
    if (d < best) {
      best = d;
      bestS = along + t * length;
    }
    along += length;
  }
  return { distance: best, s: bestS };
}

export function polylineLength(points: readonly Point[]): number {
  let length = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i] as Point;
    const b = points[i + 1] as Point;
    length += Math.hypot(b.x - a.x, b.z - a.z);
  }
  return length;
}

/** Point at arc length s of a polyline (clamped). */
export function pointAt(points: readonly Point[], s: number): Point {
  let remaining = Math.max(0, s);
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i] as Point;
    const b = points[i + 1] as Point;
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    if (remaining <= length || i + 2 === points.length) {
      const t = length === 0 ? 0 : Math.min(1, remaining / length);
      return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
    }
    remaining -= length;
  }
  return points[0] as Point;
}

/** Bounding box of a polyline grown by `margin`. */
export function polylineBounds(points: readonly Point[], margin: number): Rect {
  let x0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let z1 = -Infinity;
  for (const p of points) {
    x0 = Math.min(x0, p.x);
    z0 = Math.min(z0, p.z);
    x1 = Math.max(x1, p.x);
    z1 = Math.max(z1, p.z);
  }
  return rect(x0 - margin, z0 - margin, x1 + margin, z1 + margin);
}

export const inRect = (area: Rect, x: number, z: number) =>
  x >= area.x0 && x < area.x1 && z >= area.z0 && z < area.z1;
export const expand = (area: Rect, margin: number): Rect =>
  rect(area.x0 - margin, area.z0 - margin, area.x1 + margin, area.z1 + margin);
/** Distance from a point to a rect (0 inside). */
export function distanceToRect(area: Rect, x: number, z: number): number {
  const dx = Math.max(area.x0 - x, 0, x - area.x1);
  const dz = Math.max(area.z0 - z, 0, z - area.z1);
  return Math.sqrt(dx * dx + dz * dz);
}
export const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t);
export const smoothstep = (t: number) => {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
};
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
