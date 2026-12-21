import { describe, expect, it } from 'vitest';
import { collisionGridOf } from './zone-collision';

describe('collisionGridOf', () => {
  it('decodes the RLE runs of a zone with a map', () => {
    const grid = collisionGridOf(
      { 'zone.test': { cols: 4, rows: 2, cellSize: 0.5, blockedRuns: [1, 2, 5] } },
      { id: 'zone.test', width: 2, depth: 1 },
    );
    expect(grid.cols).toBe(4);
    expect(grid.rows).toBe(2);
    expect(grid.cellSize).toBe(0.5);
    expect(grid.blocked.length).toBe(8);
    expect([...grid.blocked]).toEqual([0, 1, 1, 0, 0, 0, 0, 0]);
  });

  it('a zone without a map is fully walkable at the zone size', () => {
    const grid = collisionGridOf({}, { id: 'zone.open', width: 10, depth: 5.2 });
    expect(grid.cols).toBe(20);
    expect(grid.rows).toBe(11);
    expect(grid.blocked.every((cell) => cell === 0)).toBe(true);
  });

  it('ignores inherited keys', () => {
    const grid = collisionGridOf({}, { id: 'toString', width: 1, depth: 1 });
    expect(grid.cols).toBe(2);
  });
});
