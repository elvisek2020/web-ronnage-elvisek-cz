/**
 * Grid A* + path smoothing (M2.md §5.3). Pure functions over a NavGrid; exported for tests, the
 * sim-runner and later AI (M3).
 */
import { GRID_PATH_SLACK } from '@ronnage/content-schema';
import type { GridCell, NavGrid, Point2 } from '../spatial';
import { CostHeap } from './open-heap';

/** Integer step costs (octile distance, deterministic): orthogonal and diagonal moves. */
export const STEP_COST = { straight: 1000, diagonal: 1414 } as const;
/** The same two for the loop of the search, where a property read each time shows. */
const { straight: STRAIGHT, diagonal: DIAGONAL } = STEP_COST;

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
  /** By code: added in whole STEP_COST units for every such cell entered; 0 = the walker does not mind it. `extra[0]` is 0. */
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
 * window seen (with the M6.2 limits about 883^2 cells = 12.5 MB, instead of 16 B per cell of the
 * whole grid). `state[i]` is `2 * generation` for a cell the current search opened and one more
 * once it closed it, so stale values of earlier searches are never read: results do not depend on
 * previous calls. One array for both, because every look at a neighbour would else miss the
 * processor's cache twice. One shared instance is safe because a search runs synchronously to
 * completion.
 */
interface Scratch {
  generation: number;
  capacity: number;
  state: Uint32Array;
  g: Float64Array;
  parent: Int32Array;
  readonly open: CostHeap;
}

/** Created on first use. */
let scratch: Scratch | null = null;

function scratchFor(cells: number): Scratch {
  scratch ??= {
    generation: 0,
    capacity: 0,
    state: new Uint32Array(0),
    g: new Float64Array(0),
    parent: new Int32Array(0),
    open: new CostHeap(),
  };
  const s = scratch;
  if (s.capacity < cells) {
    // Grow to the exact need (the largest window seen); fresh arrays are all-zero.
    s.capacity = cells;
    s.state = new Uint32Array(cells);
    s.g = new Float64Array(cells);
    s.parent = new Int32Array(cells);
    s.generation = 0;
  }
  if (s.generation >= 0x7fff_fffe) {
    s.state.fill(0);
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

/** Cost of the shortest way over open ground across so many columns and rows. */
function octile(dCol: number, dRow: number): number {
  const dc = dCol < 0 ? -dCol : dCol;
  const dr = dRow < 0 ? -dRow : dRow;
  return dc < dr ? STRAIGHT * (dr - dc) + DIAGONAL * dc : STRAIGHT * (dc - dr) + DIAGONAL * dr;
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
  const h0 = octile(start.col - goalCol, start.row - goalRow);
  // What `CostHeap` can order: no h here is above the smaller of the two. A walk ends at 200 m, 440 000 units.
  if (Math.min(maxCost, octile(cols, rows)) > CostHeap.MAX_H) {
    throw new RangeError(`findPath: a ${cols}x${rows} grid is more than a search can order`);
  }
  if (h0 > maxCost) return { ok: false, reason: 'too_far', expanded: 0 };

  // Window bounds (inclusive) and its width; local index = (row - r0) * w + (col - c0).
  const win = windowed
    ? searchWindow(grid, start, maxCost)
    : { c0: 0, r0: 0, c1: cols - 1, r1: rows - 1 };
  const { c0, r0, c1, r1 } = win;
  const w = c1 - c0 + 1;

  const avoided = limits.avoid?.cells;
  const extra = limits.avoid?.extra ?? [];

  const s = scratchFor(w * (r1 - r0 + 1));
  const opened = 2 * s.generation;
  const closed = opened + 1;
  const { open, state, g: gs, parent } = s;
  const startLocal = (start.row - r0) * w + (start.col - c0);
  const goalLocal = (goalRow - r0) * w + (goalCol - c0);
  state[startLocal] = opened;
  gs[startLocal] = 0;
  parent[startLocal] = -1;
  open.push(h0, h0, startLocal);

  let expanded = 0;
  let pruned = false;
  while (open.size > 0) {
    const current = open.pop();
    if (state[current] === closed) continue;
    state[current] = closed;
    expanded += 1;
    if (current === goalLocal) {
      return { ok: true, cells: reconstruct(parent, current, w, c0, r0), expanded };
    }
    if (expanded >= maxNodes) return { ok: false, reason: 'limit', expanded };

    const lc = current % w;
    const col = lc + c0;
    const row = (current - lc) / w + r0;
    const gCurrent = gs[current] as number;
    const cell = row * cols + col;
    // All of this runs for every expansion, so it is written out: no closure, no list of steps, and the straight
    // neighbours are looked up once for themselves and for the diagonals. A blocked start needs no word here: it is closed
    // first, and what lies beside it was opened from it for less than any way past it costs.
    const isEast = col < c1 && blocked[cell + 1] === 0;
    const isWest = col > c0 && blocked[cell - 1] === 0;
    const isSouth = row < r1 && blocked[cell + cols] === 0;
    const isNorth = row > r0 && blocked[cell - cols] === 0;
    // Diagonals last: the order only decides which parent of the same g wins. A diagonal needs both cells beside it,
    // which also keeps it inside the window.
    for (let k = 0; k < 8; k++) {
      let next = 0;
      let nextCell = 0;
      let nc = col;
      let nr = row;
      switch (k) {
        case 0:
          if (!isEast) continue;
          next = current + 1;
          nextCell = cell + 1;
          nc += 1;
          break;
        case 1:
          if (!isWest) continue;
          next = current - 1;
          nextCell = cell - 1;
          nc -= 1;
          break;
        case 2:
          if (!isSouth) continue;
          next = current + w;
          nextCell = cell + cols;
          nr += 1;
          break;
        case 3:
          if (!isNorth) continue;
          next = current - w;
          nextCell = cell - cols;
          nr -= 1;
          break;
        case 4:
          if (!(isEast && isSouth)) continue;
          next = current + w + 1;
          nextCell = cell + cols + 1;
          nc += 1;
          nr += 1;
          break;
        case 5:
          if (!(isWest && isSouth)) continue;
          next = current + w - 1;
          nextCell = cell + cols - 1;
          nc -= 1;
          nr += 1;
          break;
        case 6:
          if (!(isEast && isNorth)) continue;
          next = current - w + 1;
          nextCell = cell - cols + 1;
          nc += 1;
          nr -= 1;
          break;
        case 7:
          if (!(isWest && isNorth)) continue;
          next = current - w - 1;
          nextCell = cell - cols - 1;
          nc -= 1;
          nr -= 1;
          break;
      }
      const known = state[next];
      if (known === closed) continue;
      const diagonal = k > 3;
      if (diagonal && blocked[nextCell] !== 0) continue;
      const g =
        gCurrent +
        (diagonal ? DIAGONAL : STRAIGHT) +
        (avoided === undefined ? 0 : (extra[avoided[nextCell] as number] ?? 0));
      if (known === opened && g >= (gs[next] as number)) continue;
      const h = octile(nc - goalCol, nr - goalRow);
      if (g + h > maxCost) {
        pruned = true;
        continue;
      }
      state[next] = opened;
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
  return isSightOpen(grid, a.x, a.z, b.x, b.z, avoid, allowed);
}

/** `hasLineOfSight` on bare numbers: smoothing asks for dozens of lines per path, without an object or a closure for any. */
function isSightOpen(
  grid: NavGrid,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  avoid: AvoidedGround | undefined,
  allowed: number,
): boolean {
  const { width, depth, cellSize: size, cols, rows, blocked } = grid;
  // Written so that NaN and infinity are outside too.
  if (!(ax >= 0 && az >= 0 && ax <= width && az <= depth)) return false;
  if (!(bx >= 0 && bz >= 0 && bx <= width && bz <= depth)) return false;

  const x0 = ax / size;
  const z0 = az / size;
  const x1 = bx / size;
  const z1 = bz / size;
  let col = Math.min(Math.floor(x0), cols - 1);
  let row = Math.min(Math.floor(z0), rows - 1);
  const endCol = Math.min(Math.floor(x1), cols - 1);
  const endRow = Math.min(Math.floor(z1), rows - 1);
  // Both ends lie in the grid and every step goes towards the end, so `cell` never leaves it.
  let cell = row * cols + col;
  if (blocked[cell] !== 0) return false;
  let left = allowed;
  if (avoid !== undefined && isAvoided(avoid, cell) && --left < 0) return false;

  const dx = x1 - x0;
  const dz = z1 - z0;
  const stepX = Math.sign(dx);
  const stepZ = Math.sign(dz);
  const stepRow = stepZ * cols;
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
      cell += stepX;
      tMaxX += tDeltaX;
    } else if (canZ && (!canX || tMaxZ < tMaxX - CORNER_EPSILON)) {
      row += stepZ;
      cell += stepRow;
      tMaxZ += tDeltaZ;
    } else {
      // Exactly through a corner: both side cells must be walkable (no squeezing diagonally).
      if (blocked[cell + stepX] !== 0 || blocked[cell + stepRow] !== 0) return false;
      col += stepX;
      row += stepZ;
      cell += stepX + stepRow;
      tMaxX += tDeltaX;
      tMaxZ += tDeltaZ;
    }
    if (blocked[cell] !== 0) return false;
    if (avoid !== undefined && isAvoided(avoid, cell) && --left < 0) return false;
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

/**
 * Smoothing asks for a line from the same anchor to one cell after the other. A line never leaves the rectangle of cells
 * between its ends, so while that holds no blocked cell every line in it is open, and only what the rectangle grows by has
 * to be looked at. The first blocked cell in it proves nothing: from then on the lines decide.
 */
class OpenBox {
  private isOpen = false;
  private c0 = 0;
  private r0 = 0;
  private c1 = 0;
  private r1 = 0;
  constructor(private readonly grid: NavGrid) {}

  startAt(x: number, z: number): void {
    const { grid } = this;
    // A line to itself: is the point in the zone, on an open cell?
    this.isOpen = isSightOpen(grid, x, z, x, z, undefined, 0);
    this.c0 = this.c1 = Math.min(Math.floor(x / grid.cellSize), grid.cols - 1);
    this.r0 = this.r1 = Math.min(Math.floor(z / grid.cellSize), grid.rows - 1);
  }

  /** Takes the cell with the centre (x, z) in; false = unknown. */
  isOpenWith(col: number, row: number, x: number, z: number): boolean {
    if (!this.isOpen) return false;
    const { c0, r0, c1, r1, grid } = this;
    const west = Math.min(c0, col);
    const east = Math.max(c1, col);
    const north = Math.min(r0, row);
    const south = Math.max(r1, row);
    this.isOpen =
      x <= grid.width &&
      z <= grid.depth &&
      isAreaOpen(grid, west, north, east, r0 - 1) &&
      isAreaOpen(grid, west, r1 + 1, east, south) &&
      isAreaOpen(grid, west, r0, c0 - 1, r1) &&
      isAreaOpen(grid, c1 + 1, r0, east, r1);
    this.c0 = west;
    this.r0 = north;
    this.c1 = east;
    this.r1 = south;
    return this.isOpen;
  }
}

/** Is every cell of the rectangle open? True for an empty one. */
function isAreaOpen(
  { blocked, cols }: NavGrid,
  c0: number,
  r0: number,
  c1: number,
  r1: number,
): boolean {
  for (let row = r0; row <= r1; row++) {
    const end = row * cols + c1;
    for (let cell = row * cols + c0; cell <= end; cell++) if (blocked[cell] !== 0) return false;
  }
  return true;
}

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
  const { cellSize: size, cols } = grid;
  const result: Point2[] = [{ x: start.x, z: start.z }];
  let lastX = start.x;
  let lastZ = start.z;
  /** `crossed[i]` = avoided cells among the first `i` cells of the grid path. */
  const crossed: number[] = [0];
  if (avoid !== undefined) {
    let sum = 0;
    for (const { col, row } of cells) {
      if (isAvoided(avoid, row * cols + col)) sum += 1;
      crossed.push(sum);
    }
  }

  let anchorX = start.x;
  let anchorZ = start.z;
  // Index of the cell the anchor is the centre of; -1 = the exact start (inside cell 0).
  let anchorIndex = -1;
  /** Is (x, z) at cell `toIndex` of the grid path in sight of the anchor? */
  const isVisible = (x: number, z: number, toIndex: number): boolean => {
    const allowed =
      avoid === undefined
        ? 0
        : (crossed[toIndex + 1] as number) - (crossed[Math.max(0, anchorIndex)] as number);
    return isSightOpen(grid, anchorX, anchorZ, x, z, avoid, allowed);
  };
  const box = new OpenBox(grid);
  // On ground with a price a line must be counted, not only be open.
  if (avoid === undefined) box.startAt(anchorX, anchorZ);
  // Centres as in `cellCenter`, computed when they are asked for.
  let k = 1;
  while (k < cells.length) {
    const { col, row } = cells[k] as GridCell;
    const x = (col + 0.5) * size;
    const z = (row + 0.5) * size;
    if (box.isOpenWith(col, row, x, z) || isVisible(x, z, k)) {
      k += 1;
      continue;
    }
    // Keep the previous (farthest visible) centre and re-check centre k from it. If that is the
    // anchor itself (e.g. the start stands on a blocked cell, so nothing is "visible"), take the
    // A* step to centre k anyway so the walk always progresses.
    const keepIndex = k - 1 > anchorIndex ? k - 1 : k;
    const keep = cells[keepIndex] as GridCell;
    anchorX = (keep.col + 0.5) * size;
    anchorZ = (keep.row + 0.5) * size;
    anchorIndex = keepIndex;
    if (avoid === undefined) box.startAt(anchorX, anchorZ);
    if (lastX !== anchorX || lastZ !== anchorZ) result.push({ x: anchorX, z: anchorZ });
    lastX = anchorX;
    lastZ = anchorZ;
    if (keepIndex === k) k += 1;
  }

  const lastIndex = cells.length - 1;
  if (lastIndex > anchorIndex && !isVisible(goal.x, goal.z, lastIndex)) {
    const { col, row } = cells[lastIndex] as GridCell;
    const x = (col + 0.5) * size;
    const z = (row + 0.5) * size;
    if (lastX !== x || lastZ !== z) result.push({ x, z });
    lastX = x;
    lastZ = z;
  }
  if (result.length === 1 || lastX !== goal.x || lastZ !== goal.z) {
    result.push({ x: goal.x, z: goal.z });
  }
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
