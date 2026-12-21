/**
 * Navigation grid of `spatial` (docs/milestones/M2.md §5.1) on hand-made test maps.
 */
import { describe, expect, it } from 'vitest';
import { createTestContent, createTestMap, createTestZone } from '../../testing';
import {
  cellAt,
  cellCenter,
  isCellWalkable,
  isWalkable,
  navGridFor,
  navRegions,
  nearestWalkable,
  type NavGrid,
} from './index';

const OPEN = createTestZone({
  id: 'zone.test_open',
  spawn: { x: 50, z: 40 },
  size: { width: 100, depth: 80 },
});

// 8 x 6 cells = 4 x 3 m. Row 2 has a wall with a 1-cell gap at col 4.
const WALL_MAP = createTestMap('map.test_wall', [
  '........',
  '........',
  '####.###',
  '........',
  '.##.....',
  '.##.....',
]);
const WALLED = createTestZone({
  id: 'zone.test_walled',
  spawn: { x: 0.25, z: 0.25 },
  map: WALL_MAP,
});

const content = () =>
  createTestContent({
    zones: { [OPEN.id]: OPEN, [WALLED.id]: WALLED },
    maps: { [WALL_MAP.id]: WALL_MAP },
  });

describe('spatial.navGridFor', () => {
  it('given a zone without a map, returns an open grid of 0.5 m cells covering the zone', () => {
    const grid = navGridFor(content(), OPEN.id);
    expect(grid).toMatchObject({
      zoneId: OPEN.id,
      cols: 200,
      rows: 160,
      cellSize: 0.5,
      width: 100,
      depth: 80,
    });
    expect(grid.blocked).toHaveLength(200 * 160);
    expect(grid.blocked.every((b) => b === 0)).toBe(true);
  });

  it('given a zone whose size is not a multiple of the cell, rounds the cell count up', () => {
    const odd = createTestZone({
      id: 'zone.test_odd',
      spawn: { x: 1, z: 1 },
      size: { width: 10.2, depth: 3 },
    });
    const grid = navGridFor(createTestContent({ zones: { [odd.id]: odd } }), odd.id);
    expect([grid.cols, grid.rows, grid.width, grid.depth]).toEqual([21, 6, 10.2, 3]);
    expect(cellAt(grid, 10.2, 3)).toEqual({ col: 20, row: 5 });
    expect(cellAt(grid, 10.3, 1)).toBeNull();
  });

  it('given a zone with a map, decodes the RLE navigation grid', () => {
    const grid = navGridFor(content(), WALLED.id);
    expect(grid).toMatchObject({ cols: 8, rows: 6, cellSize: 0.5, width: 4, depth: 3 });
    const rows: string[] = [];
    for (let row = 0; row < grid.rows; row++) {
      let line = '';
      for (let col = 0; col < grid.cols; col++) line += isCellWalkable(grid, col, row) ? '.' : '#';
      rows.push(line);
    }
    expect(rows).toEqual(['........', '........', '####.###', '........', '.##.....', '.##.....']);
  });

  it('caches per content object: same bundle -> same grid, new bundle -> new grid', () => {
    const bundle = content();
    const a = navGridFor(bundle, WALLED.id);
    expect(navGridFor(bundle, WALLED.id)).toBe(a);
    expect(navGridFor(bundle, OPEN.id)).toBe(navGridFor(bundle, OPEN.id));
    // The map/zone objects are shared by both bundles here, so the grid is reused...
    expect(navGridFor(content(), WALLED.id)).toBe(a);
    // ...but a structurally equal, freshly built map is a new cache key.
    const fresh = createTestContent({
      zones: { [WALLED.id]: WALLED },
      maps: { [WALL_MAP.id]: { ...WALL_MAP, nav: { ...WALL_MAP.nav } } },
    });
    const b = navGridFor(fresh, WALLED.id);
    expect(b).not.toBe(a);
    expect(b).toEqual(a);
  });

  it('gives each zone sharing one map its own zoneId', () => {
    const twin = createTestZone({
      id: 'zone.test_twin',
      spawn: { x: 0.25, z: 0.25 },
      map: WALL_MAP,
    });
    const bundle = createTestContent({
      zones: { [WALLED.id]: WALLED, [twin.id]: twin },
      maps: { [WALL_MAP.id]: WALL_MAP },
    });
    const a = navGridFor(bundle, WALLED.id);
    const b = navGridFor(bundle, twin.id);
    expect([a.zoneId, b.zoneId]).toEqual([WALLED.id, twin.id]);
    expect(b.blocked).toBe(a.blocked);
  });

  it('throws for an unknown zone (also inherited keys) or a missing map', () => {
    const bundle = content();
    expect(() => navGridFor(bundle, 'zone.nowhere')).toThrow(/unknown zone/);
    expect(() => navGridFor(bundle, 'toString')).toThrow(/unknown zone/);
    const broken = createTestContent({ zones: { [WALLED.id]: WALLED } });
    expect(() => navGridFor(broken, WALLED.id)).toThrow(/unknown map/);
  });
});

describe('spatial grid helpers', () => {
  const grid: NavGrid = navGridFor(content(), WALLED.id);

  it('cellAt maps points to cells; the far edges belong to the last column/row', () => {
    expect(cellAt(grid, 0, 0)).toEqual({ col: 0, row: 0 });
    expect(cellAt(grid, 0.49, 0.5)).toEqual({ col: 0, row: 1 });
    expect(cellAt(grid, 4, 3)).toEqual({ col: 7, row: 5 });
    expect(cellAt(grid, 3.99, 2.99)).toEqual({ col: 7, row: 5 });
  });

  it('cellAt returns null outside the zone and for non-finite input', () => {
    expect(cellAt(grid, -0.01, 1)).toBeNull();
    expect(cellAt(grid, 1, -0.01)).toBeNull();
    expect(cellAt(grid, 4.01, 1)).toBeNull();
    expect(cellAt(grid, 1, 3.01)).toBeNull();
    expect(cellAt(grid, Number.NaN, 1)).toBeNull();
    expect(cellAt(grid, 1, Number.POSITIVE_INFINITY)).toBeNull();
  });

  it('cellCenter is the middle of the cell', () => {
    expect(cellCenter(grid, 0, 0)).toEqual({ x: 0.25, z: 0.25 });
    expect(cellCenter(grid, 7, 5)).toEqual({ x: 3.75, z: 2.75 });
  });

  it('isCellWalkable is false for blocked cells and cells outside the grid', () => {
    expect(isCellWalkable(grid, 0, 0)).toBe(true);
    expect(isCellWalkable(grid, 0, 2)).toBe(false);
    expect(isCellWalkable(grid, 4, 2)).toBe(true);
    expect(isCellWalkable(grid, -1, 0)).toBe(false);
    expect(isCellWalkable(grid, 8, 0)).toBe(false);
    expect(isCellWalkable(grid, 0, 6)).toBe(false);
    expect(isCellWalkable(grid, 0.5, 0)).toBe(false);
  });

  it('isWalkable checks the cell under a point', () => {
    expect(isWalkable(grid, 0.1, 0.1)).toBe(true);
    expect(isWalkable(grid, 0.1, 1.1)).toBe(false); // wall row
    expect(isWalkable(grid, 2.1, 1.1)).toBe(true); // the gap
    expect(isWalkable(grid, 4, 3)).toBe(true); // far corner, last cell
    expect(isWalkable(grid, 5, 1)).toBe(false); // outside
  });
});

describe('spatial.nearestWalkable', () => {
  const grid: NavGrid = navGridFor(content(), WALLED.id);

  it('returns the point itself (a copy) when it is walkable', () => {
    expect(nearestWalkable(grid, 1.1, 0.3, 2)).toEqual({ x: 1.1, z: 0.3 });
  });

  it('clamps a point outside the zone first', () => {
    expect(nearestWalkable(grid, -3, 0.3, 0)).toEqual({ x: 0, z: 0.3 });
    expect(nearestWalkable(grid, 9, 9, 0)).toEqual({ x: 4, z: 3 });
  });

  it('snaps a blocked point to the nearest walkable cell centre within the radius', () => {
    // (0.3, 1.2) lies in wall cell (0, 2); row 1 centre (0.25, 0.75) is 0.452 m away, row 3
    // centre (0.25, 1.75) 0.552 m.
    expect(nearestWalkable(grid, 0.3, 1.2, 1)).toEqual({ x: 0.25, z: 0.75 });
    // Blocked block (1..2, 4..5): (0.9, 2.6) -> (0.25, 2.75) is 0.667 m, (1.75, 2.25)... farther.
    expect(nearestWalkable(grid, 0.9, 2.6, 1)).toEqual({ x: 0.25, z: 2.75 });
  });

  it('breaks equal distances by the smaller cell index', () => {
    // (0.25, 1.25) is the centre of wall cell (0, 2): the centres above (0.25, 0.75) and below
    // (0.25, 1.75) are both exactly 0.5 m away -> the smaller index (row 1) wins.
    expect(nearestWalkable(grid, 0.25, 1.25, 0.5)).toEqual({ x: 0.25, z: 0.75 });
    // Wall cell (6, 2) has blocked left/right neighbours; above and below tie again.
    expect(nearestWalkable(grid, 3.25, 1.25, 0.5)).toEqual({ x: 3.25, z: 0.75 });
  });

  it('returns null when no walkable centre is within the radius (inclusive bound)', () => {
    expect(nearestWalkable(grid, 0.25, 1.25, 0.49)).toBeNull();
    expect(nearestWalkable(grid, 0.25, 1.25, 0)).toBeNull();
  });

  it('returns null for non-finite input', () => {
    expect(nearestWalkable(grid, Number.NaN, 1, 2)).toBeNull();
    expect(nearestWalkable(grid, 1, Number.NEGATIVE_INFINITY, 2)).toBeNull();
  });
});

describe('spatial.navRegions', () => {
  const gridOf = (rows: readonly string[]): NavGrid => {
    const map = createTestMap('map.test_regions', rows);
    const zone = createTestZone({ id: 'zone.test_regions', spawn: { x: 0.25, z: 0.25 }, map });
    return navGridFor(
      createTestContent({ zones: { [zone.id]: zone }, maps: { [map.id]: map } }),
      zone.id,
    );
  };

  it('labels edge-connected walkable cells in scan order, 0 for blocked cells', () => {
    // Bottom-right pocket touches the rest only diagonally: a diagonal step needs both
    // orthogonal neighbours walkable, so it is a region of its own.
    const grid = gridOf(['..#.', '..#.', '###.', '...#', '##.#']);
    expect(Array.from(navRegions(grid))).toEqual([
      1,
      1,
      0,
      2, //
      1,
      1,
      0,
      2,
      0,
      0,
      0,
      2,
      3,
      3,
      3,
      0,
      0,
      0,
      3,
      0,
    ]);
  });

  it('caches the labels per grid and gives one region to a fully open zone', () => {
    const grid = navGridFor(content(), OPEN.id);
    const regions = navRegions(grid);
    expect(navRegions(grid)).toBe(regions);
    expect(new Set(regions)).toEqual(new Set([1]));
  });
});
