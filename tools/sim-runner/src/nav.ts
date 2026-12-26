/**
 * Walkability grid of a zone for the scenario and its invariants (docs/milestones/M2.md §8.1).
 *
 * Deliberately independent of the sim's `spatial` nav code: an invariant that re-used the code
 * under test could not catch its bugs. Decodes the same compiled map (`decodeBlockedRuns`) with
 * the same cell convention: cell (col, row) covers x in [col * size, (col + 1) * size), z alike;
 * the far zone edges (x == width, z == depth) belong to the last column / row. A zone without a
 * map is fully walkable (MAP_CELL_SIZE_M cells), like in the sim.
 */
import {
  decodeBlockedRuns,
  floodStartsOf,
  MAP_CELL_SIZE_M,
  type ContentBundle,
  type Zone,
} from '@ronnage/content-schema';

export interface ScenarioGrid {
  readonly zoneId: string;
  readonly cols: number;
  readonly rows: number;
  readonly cellSize: number;
  /** Zone rectangle in metres (from the zone, not from the grid). */
  readonly width: number;
  readonly depth: number;
  /** One byte per cell, 1 = blocked. */
  readonly blocked: Uint8Array;
}

export class ScenarioError extends Error {
  override name = 'ScenarioError';
}

function zoneOf(content: ContentBundle, zoneId: string): Zone {
  const zone = Object.hasOwn(content.zones, zoneId) ? content.zones[zoneId] : undefined;
  if (!zone) throw new ScenarioError(`unknown zone ${zoneId}`);
  return zone;
}

/** Decodes the zone's compiled map, or an all-walkable grid for a zone without a map. */
export function scenarioGrid(content: ContentBundle, zoneId: string): ScenarioGrid {
  const zone = zoneOf(content, zoneId);
  const { width, depth } = zone.size;
  if (zone.map === undefined) {
    const cols = Math.ceil(width / MAP_CELL_SIZE_M);
    const rows = Math.ceil(depth / MAP_CELL_SIZE_M);
    return {
      zoneId,
      cols,
      rows,
      cellSize: MAP_CELL_SIZE_M,
      width,
      depth,
      blocked: new Uint8Array(cols * rows),
    };
  }
  const map = Object.hasOwn(content.maps, zone.map) ? content.maps[zone.map] : undefined;
  if (!map) throw new ScenarioError(`zone ${zoneId} references the missing map ${zone.map}`);
  const { cols, rows, cell_size_m: cellSize, blocked_runs: runs } = map.nav;
  return {
    zoneId,
    cols,
    rows,
    cellSize,
    width,
    depth,
    blocked: decodeBlockedRuns(runs, cols * rows),
  };
}

/** Cell index of (x, z), or -1 when the point is non-finite or outside the zone rectangle. */
export function cellIndexAt(grid: ScenarioGrid, x: number, z: number): number {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return -1;
  if (x < 0 || z < 0 || x > grid.width || z > grid.depth) return -1;
  const col = Math.min(Math.floor(x / grid.cellSize), grid.cols - 1);
  const row = Math.min(Math.floor(z / grid.cellSize), grid.rows - 1);
  return row * grid.cols + col;
}

/** True when (x, z) lies inside the zone on a walkable cell. */
export function isWalkablePoint(grid: ScenarioGrid, x: number, z: number): boolean {
  const index = cellIndexAt(grid, x, z);
  return index >= 0 && grid.blocked[index] === 0;
}

/**
 * Cells reachable from (x, z) by 4-neighbour steps over walkable cells (1 = reachable), the same
 * flood fill content-build uses to check that mob areas are reachable from the spawn point.
 * Empty when the start is not walkable.
 */
export function reachableFrom(grid: ScenarioGrid, x: number, z: number): Uint8Array {
  const reachable = new Uint8Array(grid.cols * grid.rows);
  const start = cellIndexAt(grid, x, z);
  if (start < 0 || grid.blocked[start] !== 0) return reachable;
  const stack = new Int32Array(grid.cols * grid.rows);
  let top = 0;
  stack[top++] = start;
  reachable[start] = 1;
  while (top > 0) {
    const index = stack[--top] as number;
    const col = index % grid.cols;
    const visit = (next: number): void => {
      if (reachable[next] === 0 && grid.blocked[next] === 0) {
        reachable[next] = 1;
        stack[top++] = next;
      }
    };
    if (col > 0) visit(index - 1);
    if (col < grid.cols - 1) visit(index + 1);
    if (index >= grid.cols) visit(index - grid.cols);
    if (index < grid.cols * (grid.rows - 1)) visit(index + grid.cols);
  }
  return reachable;
}

/**
 * R2.4: cells a character ever gets to, also through a portal of the zone (`floodStartsOf`). Not for whoever only walks: there is no way
 * on foot between them.
 */
export function reachableInZone(grid: ScenarioGrid, zone: Zone): Uint8Array {
  const reachable = new Uint8Array(grid.cols * grid.rows);
  for (const { x, z } of floodStartsOf(zone)) {
    if (reachable[cellIndexAt(grid, x, z)] === 1) continue;
    reachableFrom(grid, x, z).forEach((cell, i) => {
      if (cell === 1) reachable[i] = 1;
    });
  }
  return reachable;
}

/** Cells at most `metres` of 4-neighbour steps from (x, z): what is really near, not behind a long wall. */
export function cellsWithin(
  grid: ScenarioGrid,
  x: number,
  z: number,
  metres: number,
): ReadonlySet<number> {
  const start = cellIndexAt(grid, x, z);
  const found = new Set<number>();
  if (start < 0 || grid.blocked[start] !== 0) return found;
  let edge = [start];
  found.add(start);
  for (let step = 0; step < metres / grid.cellSize && edge.length > 0; step++) {
    const next: number[] = [];
    for (const index of edge) {
      const col = index % grid.cols;
      for (const other of [
        col > 0 ? index - 1 : -1,
        col < grid.cols - 1 ? index + 1 : -1,
        index - grid.cols,
        index + grid.cols,
      ]) {
        if (other < 0 || grid.blocked[other] !== 0 || found.has(other)) continue;
        found.add(other);
        next.push(other);
      }
    }
    edge = next;
  }
  return found;
}
