import { decodeBlockedRuns, MAP_CELL_SIZE_M, type ContentBundle } from '@ronnage/content-schema';

/**
 * Walkability grid of one zone (M2, docs/milestones/M2.md §5.1). Decoded once per content bundle
 * and zone, then shared read-only (never mutate `blocked`).
 *
 * Cell (col, row) covers x in [col * cellSize, (col + 1) * cellSize) and z likewise; index =
 * row * cols + col. The far zone edges (x == width, z == depth) belong to the last column/row.
 */
export interface NavGrid {
  readonly zoneId: string;
  readonly cols: number;
  readonly rows: number;
  /** Metres per cell (MAP_CELL_SIZE_M = 0.5 for compiled maps and open zones). */
  readonly cellSize: number;
  /**
   * Zone extent in metres. Compiled maps: cols * cellSize (= zone size, content:check). Open
   * zones: the zone size itself, so the last column/row may be partial when the size is not a
   * multiple of the cell size.
   */
  readonly width: number;
  readonly depth: number;
  /** One byte per cell, 1 = blocked. */
  readonly blocked: Uint8Array;
}

export interface GridCell {
  readonly col: number;
  readonly row: number;
}

export interface Point2 {
  readonly x: number;
  readonly z: number;
}

/**
 * Cache: compiled map nav object (or zone object for open zones) -> zoneId -> grid. Keyed by
 * the content objects themselves, so a new content bundle never sees a stale grid and the
 * entries are collected together with the bundle. Grids of zones sharing one map share `blocked`.
 */
const gridCache = new WeakMap<object, Map<string, NavGrid>>();

/**
 * Navigation grid of `zoneId`: the zone's compiled map (`content.maps[zone.map].nav`) or, for a
 * zone without a map, a fully walkable grid of MAP_CELL_SIZE_M cells covering the zone. Cached
 * per content bundle + zone (WeakMap), so repeated calls are O(1). Throws for an unknown zone or
 * a zone referencing a missing map (content-build prevents both).
 */
export function navGridFor(content: ContentBundle, zoneId: string): NavGrid {
  const zone = Object.hasOwn(content.zones, zoneId) ? content.zones[zoneId] : undefined;
  if (!zone) throw new Error(`spatial.navGridFor: unknown zone "${zoneId}"`);

  if (zone.map === undefined) {
    return cached(zone, zoneId, () => {
      const cols = Math.max(1, Math.ceil(zone.size.width / MAP_CELL_SIZE_M));
      const rows = Math.max(1, Math.ceil(zone.size.depth / MAP_CELL_SIZE_M));
      return {
        zoneId,
        cols,
        rows,
        cellSize: MAP_CELL_SIZE_M,
        width: zone.size.width,
        depth: zone.size.depth,
        blocked: new Uint8Array(cols * rows),
      };
    });
  }

  const mapId = zone.map;
  const map = Object.hasOwn(content.maps, mapId) ? content.maps[mapId] : undefined;
  if (!map)
    throw new Error(`spatial.navGridFor: zone "${zoneId}" references unknown map "${mapId}"`);
  const { nav } = map;
  return cached(nav, zoneId, (sibling) => ({
    zoneId,
    cols: nav.cols,
    rows: nav.rows,
    cellSize: nav.cell_size_m,
    width: nav.cols * nav.cell_size_m,
    depth: nav.rows * nav.cell_size_m,
    blocked: sibling?.blocked ?? decodeBlockedRuns(nav.blocked_runs, nav.cols * nav.rows),
  }));
}

function cached(
  key: object,
  zoneId: string,
  build: (sibling: NavGrid | undefined) => NavGrid,
): NavGrid {
  let byZone = gridCache.get(key);
  if (!byZone) {
    byZone = new Map();
    gridCache.set(key, byZone);
  }
  let grid = byZone.get(zoneId);
  if (!grid) {
    const sibling = byZone.values().next();
    grid = build(sibling.done ? undefined : sibling.value);
    byZone.set(zoneId, grid);
  }
  return grid;
}

/** Cell containing (x, z), or null when the point is non-finite or outside the zone. */
export function cellAt(grid: NavGrid, x: number, z: number): GridCell | null {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  if (x < 0 || z < 0 || x > grid.width || z > grid.depth) return null;
  return {
    col: Math.min(Math.floor(x / grid.cellSize), grid.cols - 1),
    row: Math.min(Math.floor(z / grid.cellSize), grid.rows - 1),
  };
}

/** Centre of a cell in metres. */
export function cellCenter(grid: NavGrid, col: number, row: number): Point2 {
  return { x: (col + 0.5) * grid.cellSize, z: (row + 0.5) * grid.cellSize };
}

/** False for cells outside the grid. */
export function isCellWalkable(grid: NavGrid, col: number, row: number): boolean {
  if (!Number.isInteger(col) || !Number.isInteger(row)) return false;
  if (col < 0 || row < 0 || col >= grid.cols || row >= grid.rows) return false;
  return grid.blocked[row * grid.cols + col] === 0;
}

/** True when (x, z) lies inside the zone on a walkable cell. */
export function isWalkable(grid: NavGrid, x: number, z: number): boolean {
  const cell = cellAt(grid, x, z);
  return cell !== null && isCellWalkable(grid, cell.col, cell.row);
}

/**
 * The given point if it is walkable, else the centre of the nearest walkable cell whose centre is
 * within `radiusM` of (x, z) (Euclidean; ties broken by the smaller cell index), else null. A
 * point outside the zone is clamped to the zone first (the distance is measured from the clamped
 * point). Non-finite input gives null. Deterministic.
 */
export function nearestWalkable(
  grid: NavGrid,
  x: number,
  z: number,
  radiusM: number,
): Point2 | null {
  if (!Number.isFinite(x) || !Number.isFinite(z) || Number.isNaN(radiusM)) return null;
  const px = Math.min(Math.max(x, 0), grid.width);
  const pz = Math.min(Math.max(z, 0), grid.depth);
  if (isWalkable(grid, px, pz)) return { x: px, z: pz };
  if (radiusM < 0) return null;

  const size = grid.cellSize;
  const lastCol = grid.cols - 1;
  const lastRow = grid.rows - 1;
  const r = Math.min(radiusM, Math.max(grid.width, grid.depth) * 2);
  const col0 = clampInt(Math.floor((px - r) / size), 0, lastCol);
  const col1 = clampInt(Math.floor((px + r) / size), 0, lastCol);
  const row0 = clampInt(Math.floor((pz - r) / size), 0, lastRow);
  const row1 = clampInt(Math.floor((pz + r) / size), 0, lastRow);
  const r2 = r * r;

  let best: Point2 | null = null;
  let bestD2 = Number.POSITIVE_INFINITY;
  // Row-major ascending scan + strict `<` keeps the smallest index among equal distances.
  for (let row = row0; row <= row1; row++) {
    const cz = (row + 0.5) * size;
    const dz = cz - pz;
    for (let col = col0; col <= col1; col++) {
      if (grid.blocked[row * grid.cols + col] !== 0) continue;
      const cx = (col + 0.5) * size;
      const dx = cx - px;
      const d2 = dx * dx + dz * dz;
      if (d2 <= r2 && d2 < bestD2) {
        bestD2 = d2;
        best = { x: cx, z: cz };
      }
    }
  }
  return best;
}

function clampInt(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Connected walkable regions of a grid (M2): `regions[row * cols + col]` is 0 for a blocked cell,
 * else the 1-based id of the cell's region. Cells are connected through their 4 edge neighbours,
 * which is exactly the connectivity of `movement`'s A* (a diagonal step needs both orthogonal
 * neighbours walkable, so it never joins regions that edges do not). Region ids grow in scan
 * order (row-major), so the labelling is deterministic. Computed once per grid (one flood fill,
 * O(cells)) and cached; never mutate the result.
 */
export function navRegions(grid: NavGrid): Int32Array {
  let regions = regionCache.get(grid);
  if (regions) return regions;
  const { cols, rows, blocked } = grid;
  const size = cols * rows;
  regions = new Int32Array(size);
  const queue = new Int32Array(size);
  let next = 0;
  for (let seed = 0; seed < size; seed++) {
    if (blocked[seed] !== 0 || regions[seed] !== 0) continue;
    next += 1;
    regions[seed] = next;
    let head = 0;
    let tail = 0;
    queue[tail++] = seed;
    while (head < tail) {
      const cell = queue[head++] as number;
      const col = cell % cols;
      const visit = (n: number) => {
        if (blocked[n] === 0 && regions[n] === 0) {
          regions[n] = next;
          queue[tail++] = n;
        }
      };
      if (col > 0) visit(cell - 1);
      if (col < cols - 1) visit(cell + 1);
      if (cell >= cols) visit(cell - cols);
      if (cell < size - cols) visit(cell + cols);
    }
  }
  regionCache.set(grid, regions);
  return regions;
}

const regionCache = new WeakMap<NavGrid, Int32Array>();
