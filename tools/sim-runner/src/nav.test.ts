import { describe, expect, it } from 'vitest';
import {
  cellIndexAt,
  cellsWithin,
  isWalkablePoint,
  reachableFrom,
  ScenarioError,
  scenarioGrid,
} from './nav';
import { MAZE_ZONE, OPEN_ZONE, testContent, testMap } from './testing';

describe('scenarioGrid', () => {
  it('is fully walkable for a zone without a map', () => {
    const grid = scenarioGrid(testContent(), OPEN_ZONE.id);
    expect(grid).toMatchObject({ cols: 400, rows: 400, cellSize: 0.5, width: 200, depth: 200 });
    expect(grid.blocked.every((b) => b === 0)).toBe(true);
  });

  it('decodes the compiled map of a zone', () => {
    const grid = scenarioGrid(testContent(true), MAZE_ZONE.id);
    expect(grid).toMatchObject({ cols: 20, rows: 20, cellSize: 0.5, width: 10, depth: 10 });
    expect([...grid.blocked]).toEqual([...testMap().blocked]);
  });

  it('throws for an unknown zone or a missing map', () => {
    expect(() => scenarioGrid(testContent(), 'zone.nowhere')).toThrow(ScenarioError);
    const content = testContent(true);
    content.maps = {};
    expect(() => scenarioGrid(content, MAZE_ZONE.id)).toThrow(/missing map/);
  });
});

describe('cell lookup', () => {
  const grid = scenarioGrid(testContent(true), MAZE_ZONE.id);

  it('maps points to cells; far edges belong to the last cell', () => {
    expect(cellIndexAt(grid, 0, 0)).toBe(0);
    expect(cellIndexAt(grid, 0.49, 0.5)).toBe(20);
    expect(cellIndexAt(grid, 10, 10)).toBe(399);
  });

  it.each([
    [-0.01, 1],
    [1, 10.01],
    [Number.NaN, 1],
    [1, Number.POSITIVE_INFINITY],
  ])('rejects (%d, %d)', (x, z) => {
    expect(cellIndexAt(grid, x, z)).toBe(-1);
    expect(isWalkablePoint(grid, x, z)).toBe(false);
  });

  it('knows walls, gaps and the border', () => {
    expect(isWalkablePoint(grid, 2, 2)).toBe(true);
    expect(isWalkablePoint(grid, 5.2, 5)).toBe(false); // wall
    expect(isWalkablePoint(grid, 5.2, 1.5)).toBe(true); // gap
    expect(isWalkablePoint(grid, 0.2, 5)).toBe(false); // border
  });
});

describe('reachableFrom', () => {
  const grid = scenarioGrid(testContent(true), MAZE_ZONE.id);

  it('floods through the gap but not into the walled pocket', () => {
    const reachable = reachableFrom(grid, 2, 2);
    expect(reachable[cellIndexAt(grid, 8, 2)]).toBe(1); // behind the wall, via the gap
    expect(reachable[cellIndexAt(grid, 8.2, 8.2)]).toBe(0); // pocket
    expect(isWalkablePoint(grid, 8.2, 8.2)).toBe(true);
    expect(reachable[cellIndexAt(grid, 5.2, 5)]).toBe(0); // wall itself
  });

  it('is empty from a blocked start', () => {
    expect(reachableFrom(grid, 5.2, 5).every((r) => r === 0)).toBe(true);
  });
});

describe('cellsWithin', () => {
  it('counts the way round a wall, not the distance through it', () => {
    const grid = scenarioGrid(testContent(true), MAZE_ZONE.id);
    const behind = cellIndexAt(grid, 6.5, 5);
    expect(cellsWithin(grid, 4, 5, 5).has(behind)).toBe(false);
    expect(cellsWithin(grid, 4, 5, 15).has(behind)).toBe(true);
    expect(cellsWithin(grid, 2, 2, 100).has(cellIndexAt(grid, 8.2, 8.2))).toBe(false);
    expect(cellsWithin(grid, 5.2, 5, 5).size).toBe(0);
  });
});
