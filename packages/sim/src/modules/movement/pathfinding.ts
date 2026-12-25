/**
 * Grid A* + path smoothing (M2.md §5.3). Pure functions over a NavGrid; exported for tests, the
 * sim-runner and later AI (M3).
 */
import { GRID_PATH_SLACK } from '@ronnage/content-schema';
import { cellCenter, type GridCell, type NavGrid, type Point2 } from '../spatial';

/** Integer step costs (octile distance, deterministic): orthogonal and diagonal moves. */
export const STEP_COST = { straight: 1000, diagonal: 1414 } as const;

export interface PathSearchLimits {
  /** Node expansions before giving up (`limit`). */
  maxNodes: number;
  /**
   * Optional cost bound in STEP_COST units: a node whose g + h exceeds it is never opened, so the
   * search only looks inside the area a path of that cost can cover. When the open list runs dry
   * after such pruning, the result is `too_far` (every path costs more than the bound).
   */
  maxCost?: number;
  /** M4.18: ground the walker rather goes round (never a wall). */
  avoid?: AvoidedGround;
}

/** M4.18 (ADR 0070): cells that cost more than their length. */
export interface AvoidedGround {
  /** `HazardGrid.cells`: 0 = ordinary ground, else the code of a hazard; same index as `NavGrid.blocked`. */
  readonly cells: Uint8Array;
  /** By code: added in STEP_COST units for every such cell entered; 0 = the walker does not mind it. `extra[0]` is 0. */
  readonly extra: readonly number[];
}

/**
 * Why a search failed: `unreachable` = no path at all (the open list emptied without pruning),
 * `too_far` = every path costs more than `maxCost`, `limit` = `maxNodes` expansions were done
 * before the goal was reached (the answer is unknown).
 */
export type PathSearchFailure = 'unreachable' | 'too_far' | 'limit';

export type PathSearchResult =
  | { ok: true; cells: GridCell[]; expanded: number }
  | { ok: false; reason: PathSearchFailure; expanded: number };

/**
 * M6.2 (docs/milestones/M6.2.md §7.1): above this many grid cells a search MUST carry `maxCost`
 * (the windowed scratch never covers a whole 2048 x 2048 grid; every production caller passes one).
 */
export const WINDOW_REQUIRED_CELLS = 1_000_000;

/**
 * Search scratch, shared by all grids and reused across searches (M6.2 §7.1, windowed A*): the
 * arrays are indexed by the LOCAL row-major index of the search window and grow to the largest
 * window seen (with the M6.2 limits about 883^2 cells = 15.6 MB, instead of 20 B per cell of the
 * whole grid). `stamp[i] === generation` marks a cell touched by the current search, so stale
 * values of earlier searches are never read: results do not depend on previous calls. One shared
 * instance is safe because a search runs synchronously to completion.
 */
interface Scratch {
  generation: number;
  capacity: number;
  stamp: Uint32Array;
  closed: Uint32Array;
  g: Float64Array;
  parent: Int32Array;
  readonly open: OpenHeap;
}

/** Created on first use (the heap class is declared below). */
let scratch: Scratch | null = null;

function scratchFor(cells: number): Scratch {
  scratch ??= {
    generation: 0,
    capacity: 0,
    stamp: new Uint32Array(0),
    closed: new Uint32Array(0),
    g: new Float64Array(0),
    parent: new Int32Array(0),
    open: new OpenHeap(),
  };
  const s = scratch;
  if (s.capacity < cells) {
    // Grow to the exact need (the largest window seen); fresh arrays are all-zero.
    s.capacity = cells;
    s.stamp = new Uint32Array(cells);
    s.closed = new Uint32Array(cells);
    s.g = new Float64Array(cells);
    s.parent = new Int32Array(cells);
    s.generation = 0;
  }
  if (s.generation >= 0xffff_fffe) {
    s.stamp.fill(0);
    s.closed.fill(0);
    s.generation = 0;
  }
  s.generation += 1;
  s.open.clear();
  return s;
}

/** M6.2: the most scratch cells any search allocated so far (memory report of the sim-runner). */
export function pathScratchCells(): number {
  return scratch?.capacity ?? 0;
}

/**
 * The rectangle of cells a search may touch (inclusive bounds, clamped to the grid). With a cost
 * bound every expanded cell lies within `floor(maxCost / straight)` Chebyshev steps of the start
 * (each step costs >= `STEP_COST.straight`) and its neighbours one step further, so the square of
 * radius `ceil(maxCost / straight) + 1` holds every cell the full-grid search would read or write.
 */
export interface SearchWindow {
  c0: number;
  r0: number;
  c1: number;
  r1: number;
}

/** @internal The window of a search from `start` with `maxCost` (whole grid when unbounded). */
export function searchWindow(grid: NavGrid, start: GridCell, maxCost: number): SearchWindow {
  if (!Number.isFinite(maxCost)) return { c0: 0, r0: 0, c1: grid.cols - 1, r1: grid.rows - 1 };
  const r = Math.ceil(Math.max(0, maxCost) / STEP_COST.straight) + 1;
  return {
    c0: Math.max(0, start.col - r),
    r0: Math.max(0, start.row - r),
    c1: Math.min(grid.cols - 1, start.col + r),
    r1: Math.min(grid.rows - 1, start.row + r),
  };
}

/**
 * @internal Binary min-heap of open nodes ordered by (f, h, cell index), kept in growable typed
 * arrays that are reused per grid. Lazy deletion: a node may be pushed again with a better f; stale
 * entries are skipped when popped (closed check). M4.15: also the open list of `findRoute`.
 */
export class OpenHeap {
  private f = new Float64Array(1024);
  private h = new Float64Array(1024);
  private index = new Int32Array(1024);
  size = 0;

  clear(): void {
    this.size = 0;
  }

  push(f: number, h: number, index: number): void {
    if (this.size === this.index.length) this.grow();
    let i = this.size;
    this.size += 1;
    // Sift up: move parents that order after the new entry down into the hole.
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.entryBefore(f, h, index, parent)) break;
      this.move(parent, i);
      i = parent;
    }
    this.set(i, f, h, index);
  }

  /** Cell index of the smallest entry (caller checks `size > 0`). */
  pop(): number {
    const top = this.index[0] as number;
    this.size -= 1;
    const n = this.size;
    if (n === 0) return top;
    // Sift the last entry down from the root: move smaller children up into the hole.
    const f = this.f[n] as number;
    const h = this.h[n] as number;
    const index = this.index[n] as number;
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      if (l >= n) break;
      const r = l + 1;
      const child = r < n && this.slotBefore(r, l) ? r : l;
      if (!this.slotBeforeEntry(child, f, h, index)) break;
      this.move(child, i);
      i = child;
    }
    this.set(i, f, h, index);
    return top;
  }

  /** Entry (f, h, index) orders before slot `b`. */
  private entryBefore(f: number, h: number, index: number, b: number): boolean {
    const fb = this.f[b] as number;
    if (f !== fb) return f < fb;
    const hb = this.h[b] as number;
    if (h !== hb) return h < hb;
    return index < (this.index[b] as number);
  }

  /** Slot `a` orders before entry (f, h, index). */
  private slotBeforeEntry(a: number, f: number, h: number, index: number): boolean {
    const fa = this.f[a] as number;
    if (fa !== f) return fa < f;
    const ha = this.h[a] as number;
    if (ha !== h) return ha < h;
    return (this.index[a] as number) < index;
  }

  private slotBefore(a: number, b: number): boolean {
    return this.entryBefore(this.f[a] as number, this.h[a] as number, this.index[a] as number, b);
  }

  private set(i: number, f: number, h: number, index: number): void {
    this.f[i] = f;
    this.h[i] = h;
    this.index[i] = index;
  }

  private move(from: number, to: number): void {
    this.set(to, this.f[from] as number, this.h[from] as number, this.index[from] as number);
  }

  private grow(): void {
    const capacity = this.index.length * 2;
    const f = new Float64Array(capacity);
    const h = new Float64Array(capacity);
    const index = new Int32Array(capacity);
    f.set(this.f);
    h.set(this.h);
    index.set(this.index);
    this.f = f;
    this.h = h;
    this.index = index;
  }
}

/** 8 neighbours: [dCol, dRow]; diagonals last (order only affects which equal-g parent wins). */
const NEIGHBOURS: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1],
];

const inGrid = (grid: NavGrid, cell: GridCell): boolean =>
  Number.isInteger(cell.col) &&
  Number.isInteger(cell.row) &&
  cell.col >= 0 &&
  cell.row >= 0 &&
  cell.col < grid.cols &&
  cell.row < grid.rows;

/**
 * A* from `start` to `goal` cell: 8 neighbours, no corner cutting (a diagonal step needs both
 * orthogonal neighbours walkable), octile heuristic with STEP_COST, ties broken by lower f, then
 * lower h, then lower cell index. The start cell counts as walkable even if blocked. Returns the
 * cell sequence incl. start and goal. `expanded` = nodes popped (closed).
 *
 * Failures: `limit` when the goal is not among the first `maxNodes` expansions (also for
 * `maxNodes` < 1); `too_far` when the open list empties after nodes beyond `maxCost` were pruned;
 * `unreachable` when it empties without pruning. Cells outside the grid or a blocked goal (other
 * than the start) are `unreachable` without any expansion; a start whose heuristic alone exceeds
 * `maxCost` is `too_far` without any expansion. With a consistent heuristic every expanded node
 * has g + h <= the optimal path cost, so a bounded search never expands a cell outside the
 * ellipse "octile(start, cell) + octile(cell, goal) <= maxCost".
 *
 * M6.2 (§7.1, windowed A*): the search runs inside `searchWindow(grid, start, maxCost)` with
 * scratch indexed by the local row-major index `(row - r0) * w + (col - c0)`. The window holds every
 * cell the full-grid search could touch and the local index orders cells like the global one, so
 * the heap pops in the same order and the result (cells, failure, `expanded`) is identical to a
 * search over the whole grid (tests compare both). Throws when a grid above
 * `WINDOW_REQUIRED_CELLS` is searched without `maxCost` (a programming error, never input).
 *
 * M4.18: entering a cell of `limits.avoid` costs its `extra` on top. The heuristic stays the plain length, so it is still
 * consistent; `maxCost` bounds the COST, which is never below the length, so the window holds as before. The start cell
 * costs nothing, a goal on such ground costs the same whatever the way.
 */
export function findPath(
  grid: NavGrid,
  start: GridCell,
  goal: GridCell,
  limits: PathSearchLimits,
): PathSearchResult {
  if (limits.maxCost === undefined && grid.cols * grid.rows > WINDOW_REQUIRED_CELLS) {
    throw new Error(
      `findPath: a ${grid.cols}x${grid.rows} grid needs limits.maxCost (windowed A*, M6.2 §7.1)`,
    );
  }
  return search(grid, start, goal, limits, true);
}

/**
 * @internal Test reference (M6.2 §7.1): the same search over the whole grid (window = grid),
 * whatever `maxCost` is. Tests assert `findPath` returns exactly the same results.
 */
export function findPathFullGrid(
  grid: NavGrid,
  start: GridCell,
  goal: GridCell,
  limits: PathSearchLimits,
): PathSearchResult {
  return search(grid, start, goal, limits, false);
}

function search(
  grid: NavGrid,
  start: GridCell,
  goal: GridCell,
  limits: PathSearchLimits,
  windowed: boolean,
): PathSearchResult {
  if (!inGrid(grid, start) || !inGrid(grid, goal)) {
    return { ok: false, reason: 'unreachable', expanded: 0 };
  }
  const { cols, rows, blocked } = grid;
  const startIndex = start.row * cols + start.col;
  const goalIndex = goal.row * cols + goal.col;
  if (goalIndex !== startIndex && blocked[goalIndex] !== 0) {
    return { ok: false, reason: 'unreachable', expanded: 0 };
  }
  const maxNodes = Math.max(0, Math.floor(limits.maxNodes));
  if (maxNodes === 0) return { ok: false, reason: 'limit', expanded: 0 };
  const maxCost = limits.maxCost ?? Number.POSITIVE_INFINITY;

  const goalCol = goal.col;
  const goalRow = goal.row;
  const heuristic = (col: number, row: number): number => {
    const dc = Math.abs(col - goalCol);
    const dr = Math.abs(row - goalRow);
    const dmin = dc < dr ? dc : dr;
    const dmax = dc < dr ? dr : dc;
    return STEP_COST.straight * (dmax - dmin) + STEP_COST.diagonal * dmin;
  };

  const h0 = heuristic(start.col, start.row);
  if (h0 > maxCost) return { ok: false, reason: 'too_far', expanded: 0 };

  // Window bounds (inclusive) and its width; local index = (row - r0) * w + (col - c0).
  const win = windowed
    ? searchWindow(grid, start, maxCost)
    : { c0: 0, r0: 0, c1: cols - 1, r1: rows - 1 };
  const { c0, r0, c1, r1 } = win;
  const w = c1 - c0 + 1;
  const walkable = (col: number, row: number): boolean => {
    if (col < c0 || row < r0 || col > c1 || row > r1) return false;
    const i = row * cols + col;
    return i === startIndex || blocked[i] === 0;
  };

  const avoided = limits.avoid?.cells;
  const extra = limits.avoid?.extra ?? [];

  const s = scratchFor(w * (r1 - r0 + 1));
  const gen = s.generation;
  const open = s.open;
  const { stamp, closed, g: gs, parent } = s;
  const startLocal = (start.row - r0) * w + (start.col - c0);
  const goalLocal = (goalRow - r0) * w + (goalCol - c0);
  stamp[startLocal] = gen;
  gs[startLocal] = 0;
  parent[startLocal] = -1;
  open.push(h0, h0, startLocal);

  let expanded = 0;
  let pruned = false;
  while (open.size > 0) {
    const current = open.pop();
    if (closed[current] === gen) continue;
    closed[current] = gen;
    expanded += 1;
    if (current === goalLocal) {
      return { ok: true, cells: reconstruct(parent, current, w, c0, r0), expanded };
    }
    if (expanded >= maxNodes) return { ok: false, reason: 'limit', expanded };

    const lc = current % w;
    const col = lc + c0;
    const row = (current - lc) / w + r0;
    const gCurrent = gs[current] as number;
    for (const [dc, dr] of NEIGHBOURS) {
      const nc = col + dc;
      const nr = row + dr;
      if (!walkable(nc, nr)) continue;
      const diagonal = dc !== 0 && dr !== 0;
      if (diagonal && (!walkable(col + dc, row) || !walkable(col, row + dr))) continue;
      const next = (nr - r0) * w + (nc - c0);
      if (closed[next] === gen) continue;
      const g =
        gCurrent +
        (diagonal ? STEP_COST.diagonal : STEP_COST.straight) +
        (avoided === undefined ? 0 : (extra[avoided[nr * cols + nc] as number] ?? 0));
      if (stamp[next] === gen && g >= (gs[next] as number)) continue;
      const h = heuristic(nc, nr);
      if (g + h > maxCost) {
        pruned = true;
        continue;
      }
      stamp[next] = gen;
      gs[next] = g;
      parent[next] = current;
      open.push(g + h, h, next);
    }
  }
  return { ok: false, reason: pruned ? 'too_far' : 'unreachable', expanded };
}

/**
 * Cost bound (STEP_COST units) of a grid path that may still smooth to at most `maxLengthM`
 * metres: the length in cells times GRID_PATH_SLACK (see @ronnage/content-schema).
 */
export function pathCostBound(maxLengthM: number, cellSizeM: number): number {
  return (maxLengthM / cellSizeM) * GRID_PATH_SLACK * STEP_COST.straight;
}

/** Walks the parent chain of local indices back to the start; global cells, start first. */
function reconstruct(
  parent: Int32Array,
  goalLocal: number,
  w: number,
  c0: number,
  r0: number,
): GridCell[] {
  const cells: GridCell[] = [];
  for (let i = goalLocal; i !== -1; i = parent[i] as number) {
    const lc = i % w;
    cells.push({ col: lc + c0, row: (i - lc) / w + r0 });
  }
  return cells.reverse();
}

/** Tolerance for "the segment passes exactly through a cell corner" in the traversal. */
const CORNER_EPSILON = 1e-12;

/**
 * True when the straight segment a-b crosses only walkable cells (supercover traversal; passing
 * exactly through a cell corner needs both side cells walkable). False when an end point is
 * non-finite or outside the zone. M4.18: with `avoid` also false when it crosses more than `allowed` such cells (the one
 * under `a` counts too).
 */
export function hasLineOfSight(
  grid: NavGrid,
  a: Point2,
  b: Point2,
  avoid?: AvoidedGround,
  allowed = 0,
): boolean {
  const inside = (p: Point2) =>
    Number.isFinite(p.x) &&
    Number.isFinite(p.z) &&
    p.x >= 0 &&
    p.z >= 0 &&
    p.x <= grid.width &&
    p.z <= grid.depth;
  if (!inside(a) || !inside(b)) return false;

  const size = grid.cellSize;
  const walk = (col: number, row: number): boolean =>
    col >= 0 &&
    row >= 0 &&
    col < grid.cols &&
    row < grid.rows &&
    grid.blocked[row * grid.cols + col] === 0;

  const x0 = a.x / size;
  const z0 = a.z / size;
  const x1 = b.x / size;
  const z1 = b.z / size;
  let col = Math.min(Math.floor(x0), grid.cols - 1);
  let row = Math.min(Math.floor(z0), grid.rows - 1);
  const endCol = Math.min(Math.floor(x1), grid.cols - 1);
  const endRow = Math.min(Math.floor(z1), grid.rows - 1);
  if (!walk(col, row)) return false;
  let left = allowed;
  /** Counts the current cell; true = one too many. */
  const spent = (): boolean => {
    if (avoid === undefined || !isAvoided(avoid, row * grid.cols + col)) return false;
    left -= 1;
    return left < 0;
  };
  if (spent()) return false;

  const dx = x1 - x0;
  const dz = z1 - z0;
  const stepX = Math.sign(dx);
  const stepZ = Math.sign(dz);
  // Parametric t (0 at a, 1 at b) of the next vertical / horizontal cell border.
  const tDeltaX = stepX !== 0 ? 1 / Math.abs(dx) : Number.POSITIVE_INFINITY;
  const tDeltaZ = stepZ !== 0 ? 1 / Math.abs(dz) : Number.POSITIVE_INFINITY;
  let tMaxX =
    stepX > 0 ? (col + 1 - x0) / dx : stepX < 0 ? (x0 - col) / -dx : Number.POSITIVE_INFINITY;
  let tMaxZ =
    stepZ > 0 ? (row + 1 - z0) / dz : stepZ < 0 ? (z0 - row) / -dz : Number.POSITIVE_INFINITY;

  // Each step moves towards the end cell along an axis that has not reached it yet, so the loop
  // ends after at most |dCol| + |dRow| steps even with rounding.
  while (col !== endCol || row !== endRow) {
    const canX = col !== endCol;
    const canZ = row !== endRow;
    if (canX && (!canZ || tMaxX < tMaxZ - CORNER_EPSILON)) {
      col += stepX;
      tMaxX += tDeltaX;
    } else if (canZ && (!canX || tMaxZ < tMaxX - CORNER_EPSILON)) {
      row += stepZ;
      tMaxZ += tDeltaZ;
    } else {
      // Exactly through a corner: both side cells must be walkable (no squeezing diagonally).
      if (!walk(col + stepX, row) || !walk(col, row + stepZ)) return false;
      col += stepX;
      row += stepZ;
      tMaxX += tDeltaX;
      tMaxZ += tDeltaZ;
    }
    if (!walk(col, row) || spent()) return false;
  }
  return true;
}

/** R2.1: how exactly `straightReach` finds the last open spot (m). */
const REACH_STEP_M = 0.1;

/** The farthest point of the straight way from `a` to `b` that is reached over open cells only; `a` itself when there is none. */
export function straightReach(grid: NavGrid, a: Point2, b: Point2): Point2 {
  if (hasLineOfSight(grid, a, b)) return { x: b.x, z: b.z };
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  if (!Number.isFinite(length) || length === 0) return { x: a.x, z: a.z };
  const at = (step: number): Point2 => {
    const share = (step * REACH_STEP_M) / length;
    return { x: a.x + (b.x - a.x) * share, z: a.z + (b.z - a.z) * share };
  };
  // What is open up to a point is open up to every nearer one.
  let open = 0;
  let closed = Math.ceil(length / REACH_STEP_M);
  while (closed - open > 1) {
    const middle = Math.floor((open + closed) / 2);
    if (hasLineOfSight(grid, a, at(middle))) open = middle;
    else closed = middle;
  }
  return at(open);
}

const isAvoided = (avoid: AvoidedGround, cell: number): boolean =>
  (avoid.extra[avoid.cells[cell] as number] ?? 0) > 0;

const samePoint = (a: Point2, b: Point2): boolean => a.x === b.x && a.z === b.z;

/**
 * String pulling: from the exact start, keep the farthest cell centre still in line of sight,
 * repeat; the exact goal replaces the last centre (if the goal is not visible from the last
 * anchor, the goal cell centre stays before it). Result starts with `start`, ends with `goal`,
 * has >= 2 points and no two equal consecutive points except possibly start == goal. Fresh
 * objects (never aliases the inputs). M4.18: with `avoid` a straight piece may not cross more such cells than the piece of
 * the grid path it replaces, or smoothing would pull the line back through the crack the search went round.
 */
export function smoothPath(
  grid: NavGrid,
  start: Point2,
  cells: readonly GridCell[],
  goal: Point2,
  avoid?: AvoidedGround,
): Point2[] {
  const first: Point2 = { x: start.x, z: start.z };
  const result: Point2[] = [first];
  const push = (p: Point2) => {
    const last = result[result.length - 1] as Point2;
    if (!samePoint(last, p)) result.push({ x: p.x, z: p.z });
  };
  const centres = cells.map((c) => cellCenter(grid, c.col, c.row));
  /** `crossed[i]` = avoided cells among the first `i` cells of the grid path. */
  const crossed: number[] = [0];
  if (avoid !== undefined) {
    for (const { col, row } of cells) {
      const before = crossed[crossed.length - 1] as number;
      crossed.push(before + (isAvoided(avoid, row * grid.cols + col) ? 1 : 0));
    }
  }
  const visible = (from: Point2, fromIndex: number, to: Point2, toIndex: number): boolean =>
    avoid === undefined
      ? hasLineOfSight(grid, from, to)
      : hasLineOfSight(
          grid,
          from,
          to,
          avoid,
          (crossed[toIndex + 1] as number) - (crossed[Math.max(0, fromIndex)] as number),
        );

  let anchor: Point2 = first;
  // Index of the centre the anchor sits on; -1 = the exact start (inside cell 0).
  let anchorIndex = -1;
  let k = 1;
  while (k < centres.length) {
    if (visible(anchor, anchorIndex, centres[k] as Point2, k)) {
      k += 1;
      continue;
    }
    // Keep the previous (farthest visible) centre and re-check centre k from it. If that is the
    // anchor itself (e.g. the start stands on a blocked cell, so nothing is "visible"), take the
    // A* step to centre k anyway so the walk always progresses.
    const keepIndex = k - 1 > anchorIndex ? k - 1 : k;
    const keep = centres[keepIndex] as Point2;
    push(keep);
    anchor = keep;
    anchorIndex = keepIndex;
    if (keepIndex === k) k += 1;
  }

  const lastIndex = centres.length - 1;
  if (lastIndex > anchorIndex && !visible(anchor, anchorIndex, goal, lastIndex)) {
    push(centres[lastIndex] as Point2);
  }
  const last = result[result.length - 1] as Point2;
  if (result.length === 1 || !samePoint(last, goal)) result.push({ x: goal.x, z: goal.z });
  return result;
}

/** Total length of a polyline in metres. */
export function pathLength(points: readonly Point2[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as Point2;
    const b = points[i] as Point2;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    total += Math.sqrt(dx * dx + dz * dz);
  }
  return total;
}

/**
 * M4.2 (ADR 0012): the prefix of a polyline up to `maxLengthM` metres along it. Keeps every point
 * whose cumulative length is <= the limit and appends the point interpolated at exactly
 * `maxLengthM` on the segment that crosses it (not when a point already lies there). A polyline
 * no longer than the limit is returned as a copy. Fresh objects (never aliases the input); with
 * >= 2 input points and a positive limit the result has >= 2 points. The cut point lies on a
 * segment of the (smoothed, line-of-sight) path, so it is walkable when the path is.
 */
export function truncatePath(points: readonly Point2[], maxLengthM: number): Point2[] {
  const first = points[0];
  if (first === undefined) return [];
  const result: Point2[] = [{ x: first.x, z: first.z }];
  let travelled = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as Point2;
    const b = points[i] as Point2;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const segment = Math.sqrt(dx * dx + dz * dz);
    if (travelled + segment <= maxLengthM) {
      result.push({ x: b.x, z: b.z });
      travelled += segment;
      continue;
    }
    const remaining = maxLengthM - travelled;
    if (remaining > 0) {
      const t = remaining / segment;
      result.push({ x: a.x + dx * t, z: a.z + dz * t });
    }
    break;
  }
  return result;
}
