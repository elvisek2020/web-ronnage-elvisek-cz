/**
 * The search, the sight line and the smoothing are written for speed (raw indexes, no closures). Here stand the plain forms
 * they were written from, and thousands of random cases must come out the same to the last bit: the ways decide where
 * everybody walks, and the number of expanded nodes pays the search credit (ADR 0008).
 */
import { describe, expect, it } from 'vitest';
import { createRng } from '../../core';
import { cellCenter, type GridCell, type NavGrid, type Point2 } from '../spatial';
import { findPathOnce } from './failed-searches';
import { CostHeap, OpenHeap } from './open-heap';
import {
  findPath,
  findPathFullGrid,
  hasLineOfSight,
  searchWindow,
  smoothPath,
  STEP_COST,
  type AvoidedGround,
  type PathSearchLimits,
  type PathSearchResult,
} from './pathfinding';

type Entry = readonly [f: number, h: number, index: number];

const isBefore = (a: Entry, b: Entry): boolean =>
  a[0] !== b[0] ? a[0] < b[0] : a[1] !== b[1] ? a[1] < b[1] : a[2] < b[2];

/** Takes the smallest entry out of a plain list. */
function takeSmallest(open: Entry[]): Entry {
  let best = 0;
  for (let i = 1; i < open.length; i++) {
    if (isBefore(open[i] as Entry, open[best] as Entry)) best = i;
  }
  return open.splice(best, 1)[0] as Entry;
}

/** Order matters: it decides which parent of the same cost wins. */
const NEIGHBOURS = [
  ...[[1, 0] as const, [-1, 0] as const, [0, 1] as const, [0, -1] as const],
  ...[[1, 1] as const, [-1, 1] as const, [1, -1] as const, [-1, -1] as const],
];

function plainSearch(
  grid: NavGrid,
  start: GridCell,
  goal: GridCell,
  { maxNodes, maxCost = Number.POSITIVE_INFINITY, avoid }: PathSearchLimits,
): PathSearchResult {
  const { cols, blocked } = grid;
  const indexOf = (col: number, row: number) => row * cols + col;
  const startIndex = indexOf(start.col, start.row);
  const goalIndex = indexOf(goal.col, goal.row);
  if (goalIndex !== startIndex && blocked[goalIndex] !== 0) {
    return { ok: false, reason: 'unreachable', expanded: 0 };
  }
  if (Math.floor(maxNodes) < 1) return { ok: false, reason: 'limit', expanded: 0 };
  const heuristic = (col: number, row: number): number => {
    const dc = Math.abs(col - goal.col);
    const dr = Math.abs(row - goal.row);
    const dmin = Math.min(dc, dr);
    return STEP_COST.straight * (Math.max(dc, dr) - dmin) + STEP_COST.diagonal * dmin;
  };
  const h0 = heuristic(start.col, start.row);
  if (h0 > maxCost) return { ok: false, reason: 'too_far', expanded: 0 };
  const { c0, r0, c1, r1 } = searchWindow(grid, start, maxCost);
  const isWalkable = (col: number, row: number): boolean =>
    col >= c0 &&
    row >= r0 &&
    col <= c1 &&
    row <= r1 &&
    (indexOf(col, row) === startIndex || blocked[indexOf(col, row)] === 0);

  const costs = new Map([[startIndex, 0]]);
  const parents = new Map([[startIndex, -1]]);
  const closed = new Set<number>();
  const open: Entry[] = [[h0, h0, startIndex]];
  let isPruned = false;
  while (open.length > 0) {
    const [, , current] = takeSmallest(open);
    if (closed.has(current)) continue;
    closed.add(current);
    const expanded = closed.size;
    if (current === goalIndex) {
      const cells: GridCell[] = [];
      for (let i = current; i !== -1; i = parents.get(i) as number) {
        cells.unshift({ col: i % cols, row: Math.floor(i / cols) });
      }
      return { ok: true, cells, expanded };
    }
    if (expanded >= Math.floor(maxNodes)) return { ok: false, reason: 'limit', expanded };
    const col = current % cols;
    const row = Math.floor(current / cols);
    for (const [dc, dr] of NEIGHBOURS) {
      if (!isWalkable(col + dc, row + dr)) continue;
      const isDiagonal = dc !== 0 && dr !== 0;
      if (isDiagonal && (!isWalkable(col + dc, row) || !isWalkable(col, row + dr))) continue;
      const next = indexOf(col + dc, row + dr);
      if (closed.has(next)) continue;
      const g =
        (costs.get(current) as number) +
        (isDiagonal ? STEP_COST.diagonal : STEP_COST.straight) +
        (avoid ? (avoid.extra[avoid.cells[next] as number] ?? 0) : 0);
      if (g >= (costs.get(next) ?? Number.POSITIVE_INFINITY)) continue;
      const h = heuristic(col + dc, row + dr);
      if (g + h > maxCost) {
        isPruned = true;
        continue;
      }
      costs.set(next, g);
      parents.set(next, current);
      open.push([g + h, h, next]);
    }
  }
  return { ok: false, reason: isPruned ? 'too_far' : 'unreachable', expanded: closed.size };
}

const isAvoided = (avoid: AvoidedGround, cell: number): boolean =>
  (avoid.extra[avoid.cells[cell] as number] ?? 0) > 0;

function plainSight(
  grid: NavGrid,
  a: Point2,
  b: Point2,
  avoid?: AvoidedGround,
  allowed = 0,
): boolean {
  const { cellSize: size, cols, rows, width, depth } = grid;
  const isInside = ({ x, z }: Point2) =>
    Number.isFinite(x) && Number.isFinite(z) && x >= 0 && z >= 0 && x <= width && z <= depth;
  if (!isInside(a) || !isInside(b)) return false;
  const isOpen = (c: number, r: number): boolean =>
    c >= 0 && r >= 0 && c < cols && r < rows && grid.blocked[r * cols + c] === 0;
  const [x0, z0, x1, z1] = [a.x / size, a.z / size, b.x / size, b.z / size];
  let col = Math.min(Math.floor(x0), cols - 1);
  let row = Math.min(Math.floor(z0), rows - 1);
  const endCol = Math.min(Math.floor(x1), cols - 1);
  const endRow = Math.min(Math.floor(z1), rows - 1);
  let left = allowed;
  const isTooMuch = (): boolean => {
    if (!avoid || !isAvoided(avoid, row * cols + col)) return false;
    left -= 1;
    return left < 0;
  };
  if (!isOpen(col, row) || isTooMuch()) return false;
  const dx = x1 - x0;
  const dz = z1 - z0;
  const stepX = Math.sign(dx);
  const stepZ = Math.sign(dz);
  let tMaxX = stepX > 0 ? (col + 1 - x0) / dx : stepX < 0 ? (x0 - col) / -dx : Infinity;
  let tMaxZ = stepZ > 0 ? (row + 1 - z0) / dz : stepZ < 0 ? (z0 - row) / -dz : Infinity;
  while (col !== endCol || row !== endRow) {
    const canX = col !== endCol;
    const canZ = row !== endRow;
    const isX = canX && (!canZ || tMaxX < tMaxZ - 1e-12);
    const isZ = !isX && canZ && (!canX || tMaxZ < tMaxX - 1e-12);
    // Exactly through a corner: both cells beside it must be open.
    if (!isX && !isZ && (!isOpen(col + stepX, row) || !isOpen(col, row + stepZ))) return false;
    if (!isZ) {
      col += stepX;
      tMaxX += 1 / Math.abs(dx);
    }
    if (!isX) {
      row += stepZ;
      tMaxZ += 1 / Math.abs(dz);
    }
    if (!isOpen(col, row) || isTooMuch()) return false;
  }
  return true;
}

function plainSmooth(
  grid: NavGrid,
  start: Point2,
  cells: readonly GridCell[],
  goal: Point2,
  avoid?: AvoidedGround,
): Point2[] {
  const result: Point2[] = [{ ...start }];
  const push = (p: Point2) => {
    const last = result.at(-1) as Point2;
    if (last.x !== p.x || last.z !== p.z) result.push({ ...p });
  };
  const centres = cells.map(({ col, row }) => cellCenter(grid, col, row));
  const crossedIn = (from: number, to: number): number =>
    avoid
      ? cells.slice(from, to).filter((c) => isAvoided(avoid, c.row * grid.cols + c.col)).length
      : 0;
  let anchor: Point2 = start;
  let anchorIndex = -1;
  const isVisible = (to: Point2, index: number): boolean =>
    plainSight(grid, anchor, to, avoid, crossedIn(Math.max(0, anchorIndex), index + 1));
  let k = 1;
  while (k < centres.length) {
    if (isVisible(centres[k] as Point2, k)) {
      k += 1;
      continue;
    }
    anchorIndex = k - 1 > anchorIndex ? k - 1 : k;
    anchor = centres[anchorIndex] as Point2;
    push(anchor);
    if (anchorIndex === k) k += 1;
  }
  const last = centres.length - 1;
  if (last > anchorIndex && !isVisible(goal, last)) push(centres[last] as Point2);
  if (result.length === 1) result.push({ ...goal });
  else push(goal);
  return result;
}

const PRICES: readonly (readonly number[])[] = [
  [0, 6000, 0],
  [0, 350, 2750],
  // The price of the water moves a little every tick; `ground.ts` rounds it to whole units.
  [0, 1235, 1],
  // A code nobody has a price for costs nothing.
  [0, 900],
];

const streamOf = (seed: number): (() => number) => {
  const rng = createRng(seed);
  return () => rng.next();
};

/** Everything a case needs, from one stream of numbers. */
function caseOf(random: () => number) {
  const int = (n: number) => Math.floor(random() * n);
  const cols = 3 + int(26);
  const rows = 3 + int(26);
  const cellSize = random() < 0.7 ? 0.5 : 0.3;
  // Often hardly anything stands in the way, as outside of the towns.
  const density = random() < 0.4 ? random() * 0.05 : random() * 0.45;
  const blocked = Uint8Array.from({ length: cols * rows }, () => (random() < density ? 1 : 0));
  // A zone without a map may end in the middle of its last cells.
  const cut = random() < 0.3 ? cellSize * random() : 0;
  const grid: NavGrid = {
    ...{ zoneId: 'zone.random', cols, rows, cellSize, blocked },
    ...{ width: cols * cellSize - cut, depth: rows * cellSize - cut },
  };
  const point = (): Point2 => ({ x: random() * grid.width, z: random() * grid.depth });
  const cellOf = ({ x, z }: Point2): GridCell => ({
    col: Math.min(Math.floor(x / cellSize), cols - 1),
    row: Math.min(Math.floor(z / cellSize), rows - 1),
  });
  const from = point();
  const to = point();
  const hot = random() * 0.6;
  const cells = Uint8Array.from({ length: cols * rows }, () => (random() < hot ? 1 + int(2) : 0));
  const avoid: AvoidedGround | undefined =
    random() < 0.5 ? { cells, extra: PRICES[int(PRICES.length)] as readonly number[] } : undefined;
  const limits: PathSearchLimits = {
    maxNodes: random() < 0.25 ? int(120) : 100_000,
    ...(random() < 0.7 ? { maxCost: 500 + random() * 45_000 } : {}),
    ...(avoid ? { avoid } : {}),
  };
  return { grid, point, cellOf, from, to, start: cellOf(from), goal: cellOf(to), avoid, limits };
}

describe('the fast forms against the plain ones', () => {
  it('given random grids, finds the same way with the same number of nodes, or fails the same', () => {
    const random = streamOf(20261228);
    const seen = new Map<string, number>();
    const note = (what: string) => seen.set(what, (seen.get(what) ?? 0) + 1);
    for (let i = 0; i < 6000; i++) {
      const { grid, start, goal, limits, from, to, avoid } = caseOf(random);
      const plain = plainSearch(grid, start, goal, limits);
      const found = findPath(grid, start, goal, limits);
      expect(found, `case ${i}`).toEqual(plain);
      expect(findPathFullGrid(grid, start, goal, limits), `case ${i}`).toEqual(plain);
      note(plain.ok ? 'ok' : plain.reason);
      if (grid.blocked[start.row * grid.cols + start.col] !== 0) note('blocked start');
      if (!plain.ok) continue;
      if (avoid) note('ok round avoided ground');
      expect(smoothPath(grid, from, plain.cells, to, avoid), `case ${i}`).toEqual(
        plainSmooth(grid, from, plain.cells, to, avoid),
      );
    }
    // Every kind of answer really came up.
    for (const kind of ['ok', 'ok round avoided ground', 'blocked start']) {
      expect(seen.get(kind), kind).toBeGreaterThan(300);
    }
    for (const kind of ['unreachable', 'too_far', 'limit']) {
      expect(seen.get(kind), kind).toBeGreaterThan(100);
    }
  });

  it('given the same search again with other limits, answers from memory as if it had searched', () => {
    const random = streamOf(5);
    const seen = new Map<string, number>();
    for (let i = 0; i < 400; i++) {
      const { grid, point, cellOf, limits } = caseOf(random);
      const spots = [point(), point(), point()].map(cellOf);
      // More pairs, bounds and node limits than are kept, each of them several times.
      for (let k = 0; k < 40; k++) {
        const pick = (n: number) => Math.floor(random() * n);
        const [start, goal] = [spots[pick(3)] as GridCell, spots[pick(3)] as GridCell];
        const maxCost = [limits.maxCost ?? 9_000, 7_000.5, 15_000, 30_000][pick(4)] as number;
        const maxNodes = [pick(60), pick(400), 100_000][pick(3)] as number;
        const once = findPathOnce(grid, start, goal, { maxNodes, maxCost });
        expect(once, `case ${i}, ${k}`).toEqual(findPath(grid, start, goal, { maxNodes, maxCost }));
        const kind = once.ok ? 'ok' : once.reason;
        seen.set(kind, (seen.get(kind) ?? 0) + 1);
      }
    }
    for (const kind of ['ok', 'unreachable', 'too_far', 'limit']) {
      expect(seen.get(kind), kind).toBeGreaterThan(300);
    }
  });

  it('given random lines, also along borders and through corners, sees the same', () => {
    const random = streamOf(7);
    let open = 0;
    const total = 20_000;
    for (let i = 0; i < total; i += 10) {
      const { grid, point, avoid } = caseOf(random);
      for (let k = 0; k < 10; k++) {
        const snap = k % 3 === 0 ? grid.cellSize : k % 3 === 1 ? grid.cellSize / 2 : 0;
        const at = (): Point2 => {
          const { x, z } = point();
          return snap === 0
            ? { x, z }
            : { x: Math.round(x / snap) * snap, z: Math.round(z / snap) * snap };
        };
        const a = at();
        const b = at();
        const allowed = Math.floor(random() * 6);
        const plain = plainSight(grid, a, b, avoid, allowed);
        expect(hasLineOfSight(grid, a, b, avoid, allowed), `line ${i + k}`).toBe(plain);
        if (plain) open += 1;
      }
    }
    expect(open).toBeGreaterThan(total / 10);
    expect(open).toBeLessThan((total * 9) / 10);
  });

  it('given pushes and pops in any order, both heaps give the smallest entry each time', () => {
    const random = streamOf(99);
    const [any, whole] = [new OpenHeap(), new CostHeap()];
    for (let round = 0; round < 60; round++) {
      any.clear();
      whole.clear();
      const plain: Entry[] = [];
      // Few different values, so that f and h tie often; more entries than the first 1024 slots.
      for (let i = 0; i < 3000; i++) {
        if (plain.length > 0 && random() < (round % 2 === 0 ? 0.45 : 0.2)) {
          const smallest = takeSmallest(plain)[2];
          expect([any.pop(), whole.pop()]).toEqual([smallest, smallest]);
        } else {
          // At the far end of what the key of `CostHeap` can hold.
          const f = 2 ** 30 - 9 + Math.floor(random() * 9);
          const h = CostHeap.MAX_H - Math.floor(random() * 5);
          const entry: Entry = [f, h, i];
          any.push(...entry);
          whole.push(...entry);
          plain.push(entry);
        }
        expect([any.size, whole.size]).toEqual([plain.length, plain.length]);
      }
    }
  });
});
