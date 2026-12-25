/**
 * Pure A*, line of sight and string pulling (docs/milestones/M2.md §5.3) on hand-made grids.
 */
import { pathSearchAreaCells } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { createTestContent, createTestMap, createTestZone } from '../../testing';
import { isCellWalkable, navGridFor, type GridCell, type NavGrid } from '../spatial';
import {
  findPath as findPathWindowed,
  hasLineOfSight,
  straightReach,
  pathCostBound,
  pathScratchCells,
  searchWindow,
  smoothPath,
  STEP_COST,
  truncatePath,
  WINDOW_REQUIRED_CELLS,
} from './index';
import { findPathFullGrid, pathLength } from './pathfinding';

/**
 * M6.2 (§7.1): every search of these tests runs windowed AND over the whole grid; the results
 * (cells, failure reason, expansions) must be identical.
 */
function findPath(
  ...args: Parameters<typeof findPathWindowed>
): ReturnType<typeof findPathWindowed> {
  const windowed = findPathWindowed(...args);
  const full = findPathFullGrid(...args);
  expect(windowed).toEqual(full);
  return windowed;
}

/** Grid from ASCII rows (`#` blocked), via a test zone + compiled test map. */
function gridOf(rows: readonly string[]): NavGrid {
  const map = createTestMap('map.test_grid', rows);
  const zone = createTestZone({ id: 'zone.test_grid', spawn: { x: 0.25, z: 0.25 }, map });
  return navGridFor(
    createTestContent({ zones: { [zone.id]: zone }, maps: { [map.id]: map } }),
    zone.id,
  );
}

const cell = (col: number, row: number): GridCell => ({ col, row });
const LIMITS = { maxNodes: 10_000 };

/** Cost of a cell sequence with STEP_COST (asserts every step is to an 8-neighbour). */
function costOf(cells: readonly GridCell[]): number {
  let cost = 0;
  for (let i = 1; i < cells.length; i++) {
    const a = cells[i - 1] as GridCell;
    const b = cells[i] as GridCell;
    const dc = Math.abs(a.col - b.col);
    const dr = Math.abs(a.row - b.row);
    expect(Math.max(dc, dr)).toBe(1);
    cost += dc + dr === 2 ? STEP_COST.diagonal : STEP_COST.straight;
  }
  return cost;
}

/** Every step stays on walkable cells and never cuts a blocked corner. */
function expectValidCells(grid: NavGrid, cells: readonly GridCell[]): void {
  cells.slice(1).forEach((c, i) => {
    const prev = cells[i] as GridCell;
    expect(isCellWalkable(grid, c.col, c.row)).toBe(true);
    if (c.col !== prev.col && c.row !== prev.row) {
      expect(isCellWalkable(grid, c.col, prev.row)).toBe(true);
      expect(isCellWalkable(grid, prev.col, c.row)).toBe(true);
    }
  });
}

describe('movement.findPath', () => {
  it('given an open grid, walks diagonally then straight at octile cost', () => {
    const grid = gridOf(Array.from({ length: 6 }, () => '..........'));
    const result = findPath(grid, cell(0, 0), cell(7, 3), LIMITS);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.cells[0]).toEqual(cell(0, 0));
    expect(result.cells.at(-1)).toEqual(cell(7, 3));
    expect(costOf(result.cells)).toBe(3 * STEP_COST.diagonal + 4 * STEP_COST.straight);
    expect(result.expanded).toBeGreaterThan(0);
  });

  it('given a symmetric open grid, always returns the same tie-broken path', () => {
    const grid = gridOf(Array.from({ length: 5 }, () => '.....'));
    const first = findPath(grid, cell(0, 0), cell(4, 2), LIMITS);
    const second = findPath(grid, cell(0, 0), cell(4, 2), LIMITS);
    expect(second).toEqual(first);
    // Every octile-optimal path ties on f; the lower h wins, so the diagonals come first.
    expect(first).toEqual({
      ok: true,
      cells: [cell(0, 0), cell(1, 1), cell(2, 2), cell(3, 2), cell(4, 2)],
      expanded: 5,
    });
  });

  it('given a wall with one gap, detours through the gap', () => {
    const grid = gridOf(['.......', '.......', '###.###', '.......', '.......']);
    const result = findPath(grid, cell(0, 0), cell(0, 4), LIMITS);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expectValidCells(grid, result.cells);
    expect(result.cells).toContainEqual(cell(3, 2));
  });

  it('never cuts corners: a diagonal between two blocked cells is impassable', () => {
    const grid = gridOf(['.#', '#.']);
    expect(findPath(grid, cell(0, 0), cell(1, 1), LIMITS)).toMatchObject({
      ok: false,
      reason: 'unreachable',
    });
  });

  it('never cuts corners: one blocked orthogonal forces the orthogonal detour', () => {
    const grid = gridOf(['.#.', '...']);
    const result = findPath(grid, cell(0, 0), cell(1, 1), LIMITS);
    expect(result).toMatchObject({ ok: true, cells: [cell(0, 0), cell(0, 1), cell(1, 1)] });
  });

  it('given a walled-in goal, exhausts the reachable area and reports unreachable', () => {
    const grid = gridOf(['......', '..###.', '..#.#.', '..###.', '......']);
    const result = findPath(grid, cell(0, 0), cell(3, 2), LIMITS);
    // 30 cells - 8 wall - 1 enclosed = 21 reachable cells, all expanded once.
    expect(result).toEqual({ ok: false, reason: 'unreachable', expanded: 21 });
  });

  it('given a blocked goal, fails without expanding anything', () => {
    const grid = gridOf(['....', '.#..']);
    expect(findPath(grid, cell(0, 0), cell(1, 1), LIMITS)).toEqual({
      ok: false,
      reason: 'unreachable',
      expanded: 0,
    });
  });

  it('given cells outside the grid or maxNodes 0, fails without expanding anything', () => {
    const grid = gridOf(['....', '....']);
    const fail = { ok: false, reason: 'unreachable', expanded: 0 };
    expect(findPath(grid, cell(-1, 0), cell(1, 1), LIMITS)).toEqual(fail);
    expect(findPath(grid, cell(0, 0), cell(4, 0), LIMITS)).toEqual(fail);
    expect(findPath(grid, cell(0, 0), cell(1, 1), { maxNodes: 0 })).toEqual({
      ok: false,
      reason: 'limit',
      expanded: 0,
    });
  });

  it('given the node cap, gives up after exactly maxNodes expansions', () => {
    // A long U-shaped detour: the goal is right below the start behind a wall.
    const grid = gridOf(['..........', '#########.', '..........']);
    const unlimited = findPath(grid, cell(0, 0), cell(0, 2), LIMITS);
    expect(unlimited.ok).toBe(true);
    const needed = unlimited.expanded;
    expect(findPath(grid, cell(0, 0), cell(0, 2), { maxNodes: needed })).toMatchObject({
      ok: true,
      expanded: needed,
    });
    expect(findPath(grid, cell(0, 0), cell(0, 2), { maxNodes: needed - 1 })).toEqual({
      ok: false,
      reason: 'limit',
      expanded: needed - 1,
    });
  });

  it('given a cost bound, finds paths within it and reports too_far when every path is costlier', () => {
    // Same U-shaped detour: 9 east, 2 south around the wall end, 9 west = 20 straight steps
    // (no corner cutting, so no diagonal around the wall end).
    const grid = gridOf(['..........', '#########.', '..........']);
    const optimal = findPath(grid, cell(0, 0), cell(0, 2), LIMITS);
    if (!optimal.ok) throw new Error('expected a path');
    const cost = costOf(optimal.cells);
    expect(cost).toBe(20 * STEP_COST.straight);
    const within = findPath(grid, cell(0, 0), cell(0, 2), { ...LIMITS, maxCost: cost });
    expect(within).toEqual(optimal);
    const tooFar = findPath(grid, cell(0, 0), cell(0, 2), { ...LIMITS, maxCost: cost - 1 });
    expect(tooFar).toMatchObject({ ok: false, reason: 'too_far' });
    // The bound keeps the search inside its ellipse: fewer expansions than the full search.
    expect(tooFar.expanded).toBeLessThan(optimal.expanded);
    // A goal whose straight-line cost alone exceeds the bound costs no expansion at all.
    expect(
      findPath(grid, cell(0, 0), cell(9, 0), { ...LIMITS, maxCost: 8 * STEP_COST.straight }),
    ).toEqual({ ok: false, reason: 'too_far', expanded: 0 });
  });

  it('given a cost bound and a walled-in goal, still says unreachable when nothing was pruned', () => {
    const grid = gridOf(['..#..', '..#..', '..#..']);
    expect(findPath(grid, cell(0, 0), cell(4, 0), { ...LIMITS, maxCost: 1e9 })).toMatchObject({
      ok: false,
      reason: 'unreachable',
    });
  });

  it('given a long detour around a wall, a bounded search with the derived cap finds it', () => {
    // 150 x 150 m (300 x 300 cells) with a wall across the map at z = 75 m, open only at both
    // ends. Start and goal sit 4 m apart on both sides of the middle of the wall: the detour
    // around either end is ~150 m (within 160 m) but needs far more than 16 000 expansions.
    const rows = Array.from({ length: 300 }, (_, row) =>
      row === 150 ? '.' + '#'.repeat(298) + '.' : '.'.repeat(300),
    );
    const grid = gridOf(rows);
    const bound = pathCostBound(160, grid.cellSize);
    const cap = pathSearchAreaCells(160, grid.cellSize);
    const near = findPath(grid, cell(150, 146), cell(150, 154), { maxNodes: cap, maxCost: bound });
    expect(near.ok).toBe(true);
    // The old fixed cap of 16 000 expansions refused this reachable detour as "unreachable".
    expect(near.expanded).toBeGreaterThan(16_000);
    expect(findPath(grid, cell(150, 146), cell(150, 154), { maxNodes: 16_000 })).toMatchObject({
      ok: false,
      reason: 'limit',
    });

    // 100 x 100 m with the wall open only at the east edge, start and goal at its west end:
    // the detour is ~196 m, so the bounded search proves "too far" within the cap.
    const farRows = Array.from({ length: 200 }, (_, row) =>
      row === 100 ? '#'.repeat(198) + '..' : '.'.repeat(200),
    );
    const far = gridOf(farRows);
    const result = findPath(far, cell(2, 96), cell(2, 104), { maxNodes: cap, maxCost: bound });
    expect(result).toMatchObject({ ok: false, reason: 'too_far' });
    expect(result.expanded).toBeLessThanOrEqual(cap);
  });

  it('treats a blocked start cell as walkable (a character never gets stuck)', () => {
    const grid = gridOf(['#...', '....']);
    const result = findPath(grid, cell(0, 0), cell(3, 0), LIMITS);
    expect(result).toMatchObject({ ok: true });
    if (result.ok) expect(result.cells[0]).toEqual(cell(0, 0));
  });

  it('given start == goal, returns the single cell', () => {
    const grid = gridOf(['..']);
    expect(findPath(grid, cell(1, 0), cell(1, 0), LIMITS)).toEqual({
      ok: true,
      cells: [cell(1, 0)],
      expanded: 1,
    });
  });

  it('given a river with one bridge, crosses on the bridge', () => {
    // River in cols 5..6, bridge in row 4 only.
    const rows = Array.from({ length: 9 }, (_, r) => (r === 4 ? '............' : '.....##.....'));
    const grid = gridOf(rows);
    const result = findPath(grid, cell(1, 0), cell(10, 8), LIMITS);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expectValidCells(grid, result.cells);
    expect(result.cells).toContainEqual(cell(5, 4));
    expect(result.cells).toContainEqual(cell(6, 4));
  });

  it('does not depend on earlier searches on the same grid (scratch reuse)', () => {
    const grid = gridOf(['.......', '.......', '###.###', '.......', '.......']);
    const before = findPath(grid, cell(6, 4), cell(0, 0), LIMITS);
    findPath(grid, cell(0, 0), cell(6, 4), LIMITS);
    findPath(grid, cell(0, 0), cell(1, 0), { maxNodes: 1 });
    expect(findPath(grid, cell(6, 4), cell(0, 0), LIMITS)).toEqual(before);
  });
});

describe('movement.hasLineOfSight', () => {
  const grid = gridOf(['......', '..#...', '......', '......']);

  it('is true across open cells and false through a blocked cell', () => {
    expect(hasLineOfSight(grid, { x: 0.25, z: 0.25 }, { x: 2.75, z: 0.25 })).toBe(true);
    expect(hasLineOfSight(grid, { x: 0.25, z: 0.75 }, { x: 2.75, z: 0.75 })).toBe(false);
    expect(hasLineOfSight(grid, { x: 1.25, z: 0.25 }, { x: 1.25, z: 1.75 })).toBe(false);
  });

  it('checks every cell a diagonal segment touches (supercover)', () => {
    // (0.25, 0.25) -> (2.25, 1.25) grazes cell (2, 1) on its way.
    expect(hasLineOfSight(grid, { x: 0.25, z: 0.25 }, { x: 2.25, z: 1.25 })).toBe(false);
    expect(hasLineOfSight(grid, { x: 0.25, z: 1.75 }, { x: 2.75, z: 1.75 })).toBe(true);
  });

  it('needs both side cells when passing exactly through a corner', () => {
    // (0.25, 0.25) -> (0.75, 0.75) passes exactly through the corner (0.5, 0.5).
    const corner = gridOf(['.#', '..']);
    const pinch = gridOf(['.#', '#.']);
    expect(hasLineOfSight(pinch, { x: 0.25, z: 0.25 }, { x: 0.75, z: 0.75 })).toBe(false);
    const open = gridOf(['..', '..']);
    expect(hasLineOfSight(open, { x: 0.25, z: 0.25 }, { x: 0.75, z: 0.75 })).toBe(true);
    // One side blocked is enough to block an exact corner pass.
    expect(hasLineOfSight(corner, { x: 0.25, z: 0.25 }, { x: 0.75, z: 0.75 })).toBe(false);
  });

  it('is false for end points outside the zone or non-finite', () => {
    expect(hasLineOfSight(grid, { x: -1, z: 0.25 }, { x: 1, z: 0.25 })).toBe(false);
    expect(hasLineOfSight(grid, { x: 0.25, z: 0.25 }, { x: Number.NaN, z: 1 })).toBe(false);
  });

  it('accepts end points on the far zone edge', () => {
    expect(hasLineOfSight(grid, { x: 3, z: 2 }, { x: 0.25, z: 2 })).toBe(true);
  });

  it('is symmetric on these cases', () => {
    const pairs: [{ x: number; z: number }, { x: number; z: number }][] = [
      [
        { x: 0.25, z: 0.25 },
        { x: 2.25, z: 1.25 },
      ],
      [
        { x: 0.1, z: 1.9 },
        { x: 2.9, z: 0.1 },
      ],
      [
        { x: 0.25, z: 1.75 },
        { x: 2.75, z: 1.75 },
      ],
    ];
    for (const [a, b] of pairs) {
      expect(hasLineOfSight(grid, a, b)).toBe(hasLineOfSight(grid, b, a));
    }
  });
});

describe('movement.smoothPath', () => {
  it('given an open grid, reduces the path to start and goal', () => {
    const grid = gridOf(Array.from({ length: 6 }, () => '..........'));
    const found = findPath(grid, cell(0, 0), cell(7, 3), LIMITS);
    if (!found.ok) throw new Error('path expected');
    const start = { x: 0.1, z: 0.2 };
    const goal = { x: 3.8, z: 1.6 };
    expect(smoothPath(grid, start, found.cells, goal)).toEqual([start, goal]);
  });

  it('given an L-shaped corridor, keeps the corner cell centre', () => {
    const grid = gridOf(['.....', '####.', '####.', '####.']);
    const found = findPath(grid, cell(0, 0), cell(4, 3), LIMITS);
    if (!found.ok) throw new Error('path expected');
    const points = smoothPath(grid, { x: 0.25, z: 0.25 }, found.cells, { x: 2.2, z: 1.9 });
    expect(points).toEqual([
      { x: 0.25, z: 0.25 },
      { x: 2.25, z: 0.25 },
      { x: 2.2, z: 1.9 },
    ]);
    for (let i = 1; i < points.length; i++) {
      expect(hasLineOfSight(grid, points[i - 1]!, points[i]!)).toBe(true);
    }
  });

  it('given a wall with a gap, every smoothed segment has line of sight', () => {
    const grid = gridOf(['.......', '.......', '###.###', '.......', '.......']);
    const found = findPath(grid, cell(0, 0), cell(6, 4), LIMITS);
    if (!found.ok) throw new Error('path expected');
    const points = smoothPath(grid, { x: 0.25, z: 0.25 }, found.cells, { x: 3.25, z: 2.25 });
    expect(points.length).toBeGreaterThanOrEqual(3);
    expect(points[0]).toEqual({ x: 0.25, z: 0.25 });
    expect(points.at(-1)).toEqual({ x: 3.25, z: 2.25 });
    for (let i = 1; i < points.length; i++) {
      expect(hasLineOfSight(grid, points[i - 1]!, points[i]!)).toBe(true);
    }
  });

  it('given a single cell, returns start and goal; never aliases the inputs', () => {
    const grid = gridOf(['..']);
    const start = { x: 0.1, z: 0.1 };
    const goal = { x: 0.4, z: 0.4 };
    const points = smoothPath(grid, start, [cell(0, 0)], goal);
    expect(points).toEqual([start, goal]);
    expect(points[0]).not.toBe(start);
    expect(points[1]).not.toBe(goal);
  });

  it('given a start on a blocked cell, still produces a walkable route via the A* cells', () => {
    const grid = gridOf(['#...', '....']);
    const found = findPath(grid, cell(0, 0), cell(3, 1), LIMITS);
    if (!found.ok) throw new Error('path expected');
    const points = smoothPath(grid, { x: 0.25, z: 0.25 }, found.cells, { x: 1.75, z: 0.75 });
    expect(points[0]).toEqual({ x: 0.25, z: 0.25 });
    expect(points.at(-1)).toEqual({ x: 1.75, z: 0.75 });
    // From the second point on, every segment is clear.
    for (let i = 2; i < points.length; i++) {
      expect(hasLineOfSight(grid, points[i - 1]!, points[i]!)).toBe(true);
    }
  });
});

describe('truncatePath (M4.2, ADR 0012)', () => {
  const L = [
    { x: 0, z: 0 },
    { x: 10, z: 0 },
    { x: 10, z: 10 },
  ];

  it('cuts inside a segment at exactly the limit', () => {
    const cut = truncatePath(L, 13);
    expect(cut).toEqual([
      { x: 0, z: 0 },
      { x: 10, z: 0 },
      { x: 10, z: 3 },
    ]);
    expect(pathLength(cut)).toBeCloseTo(13, 9);
  });

  it('cuts the first segment, keeping >= 2 points', () => {
    const cut = truncatePath(L, 4);
    expect(cut).toEqual([
      { x: 0, z: 0 },
      { x: 4, z: 0 },
    ]);
  });

  it('interpolates along a diagonal segment', () => {
    const cut = truncatePath(
      [
        { x: 1, z: 1 },
        { x: 4, z: 5 },
      ],
      2.5,
    );
    expect(cut[1]?.x).toBeCloseTo(2.5, 12);
    expect(cut[1]?.z).toBeCloseTo(3, 12);
    expect(pathLength(cut)).toBeCloseTo(2.5, 12);
  });

  it('given a corner exactly on the cut, ends at the corner without a duplicate', () => {
    expect(truncatePath(L, 10)).toEqual([
      { x: 0, z: 0 },
      { x: 10, z: 0 },
    ]);
  });

  it('given a path no longer than the limit, returns a fresh copy', () => {
    const exact = truncatePath(L, 20);
    const longer = truncatePath(L, 100);
    expect(exact).toEqual(L);
    expect(longer).toEqual(L);
    expect(longer).not.toBe(L);
    expect(longer[0]).not.toBe(L[0]);
  });

  it('given an empty input, returns an empty path', () => {
    expect(truncatePath([], 5)).toEqual([]);
  });
});

/** Deterministic integer hash (xorshift-multiply), for obstacle grids without Math.random. */
function hash(a: number, b: number, seed: number): number {
  let h = (a * 374761393 + b * 668265263 + seed * 2246822519) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/** ASCII rows with ~`density` blocked cells, a few walls and a gap pattern. */
function noisyRows(cols: number, rows: number, density: number, seed: number): string[] {
  return Array.from({ length: rows }, (_, r) =>
    Array.from({ length: cols }, (_, c) => {
      if (c % 23 === 11 && r % 17 !== 3) return '#'; // long walls with gaps
      return hash(c, r, seed) % 1000 < density * 1000 ? '#' : '.';
    }).join(''),
  );
}

describe('movement.findPath windowed (M6.2 §7.1)', () => {
  it('the window holds every cell a cost-bounded search can touch, clamped to the grid', () => {
    const grid = gridOf(Array.from({ length: 40 }, () => '.'.repeat(60)));
    expect(searchWindow(grid, cell(30, 20), 5_000)).toEqual({ c0: 24, r0: 14, c1: 36, r1: 26 });
    expect(searchWindow(grid, cell(2, 1), 5_500)).toEqual({ c0: 0, r0: 0, c1: 9, r1: 8 });
    expect(searchWindow(grid, cell(2, 1), Number.POSITIVE_INFINITY)).toEqual({
      c0: 0,
      r0: 0,
      c1: 59,
      r1: 39,
    });
  });

  it('given random obstacle grids and cost bounds, returns exactly the full-grid results', () => {
    let compared = 0;
    for (const seed of [1, 2, 3]) {
      const grid = gridOf(noisyRows(90, 70, 0.22, seed));
      for (let k = 0; k < 40; k++) {
        const start = cell(hash(k, 1, seed) % 90, hash(k, 2, seed) % 70);
        const goal = cell(hash(k, 3, seed) % 90, hash(k, 4, seed) % 70);
        for (const maxCost of [3_000, 12_000, 40_000, 95_000, undefined]) {
          const limits = maxCost === undefined ? { maxNodes: 4_000 } : { maxNodes: 4_000, maxCost };
          const windowed = findPathWindowed(grid, start, goal, limits);
          expect(windowed).toEqual(findPathFullGrid(grid, start, goal, limits));
          compared += 1;
        }
      }
    }
    expect(compared).toBe(3 * 40 * 5);
  });

  it('given a bounded search near the grid edge and the node cap, results stay identical', () => {
    const grid = gridOf(noisyRows(50, 50, 0.3, 9));
    for (const [start, goal] of [
      [cell(0, 0), cell(12, 9)],
      [cell(49, 49), cell(30, 41)],
      [cell(0, 49), cell(20, 30)],
    ] as const) {
      for (const maxNodes of [1, 7, 60, 5_000]) {
        const limits = { maxNodes, maxCost: 30_000 };
        expect(findPathWindowed(grid, start, goal, limits)).toEqual(
          findPathFullGrid(grid, start, goal, limits),
        );
      }
    }
  });

  it('given a grid above 1 M cells, needs maxCost and allocates only the window', () => {
    const size = 1100; // 1.21 M cells
    expect(size * size).toBeGreaterThan(WINDOW_REQUIRED_CELLS);
    const grid = gridOf(Array.from({ length: size }, () => '.'.repeat(size)));
    expect(() => findPathWindowed(grid, cell(500, 500), cell(510, 505), LIMITS)).toThrow(/maxCost/);
    const maxCost = pathCostBound(20, grid.cellSize); // 20 m bound = 40 cells x slack
    const result = findPathWindowed(grid, cell(500, 500), cell(530, 520), {
      maxNodes: 50_000,
      maxCost,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.cells.at(-1)).toEqual(cell(530, 520));
    expect(costOf(result.cells)).toBe(20 * STEP_COST.diagonal + 10 * STEP_COST.straight);
    // The shared scratch never grows to the grid: it is sized by the largest window so far.
    expect(pathScratchCells()).toBeLessThan(size * size);
  });
});

describe('movement.straightReach (R2.1)', () => {
  // A wall in the third column of the second row, cells of 0.5 m.
  const grid = gridOf(['......', '..#...', '......', '......']);
  const from = { x: 0.25, z: 0.75 };

  it('is the goal when the way is open, else the last open spot in front of the wall', () => {
    expect(straightReach(grid, { x: 0.25, z: 0.25 }, { x: 2.75, z: 0.25 })).toEqual({
      x: 2.75,
      z: 0.25,
    });
    const end = straightReach(grid, from, { x: 2.75, z: 0.75 });
    expect(end.z).toBe(0.75);
    expect(end.x).toBeGreaterThan(0.85);
    expect(end.x).toBeLessThanOrEqual(1);
    expect(hasLineOfSight(grid, from, end)).toBe(true);
  });

  it('ends at the edge of the zone and never leaves the start without a way', () => {
    const end = straightReach(grid, from, { x: -9, z: 0.75 });
    expect(end.x).toBeGreaterThanOrEqual(0);
    expect(end.x).toBeLessThan(0.11);
    expect(straightReach(grid, from, { x: Number.NaN, z: 0 })).toEqual(from);
    expect(straightReach(grid, from, from)).toEqual(from);
  });
});
