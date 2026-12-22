import { describe, expect, it } from 'vitest';
import { packRuns } from './scene-codec';
import { collisionGridOf, collisionGridOfMap } from './zone-collision';

describe('collisionGridOf', () => {
  it('decodes the packed RLE runs of a zone with a map', () => {
    const grid = collisionGridOf(
      {
        'zone.test': {
          mapId: 'map.test',
          cols: 4,
          rows: 2,
          cellSize: 0.5,
          blockedRuns: packRuns([1, 2, 5]),
        },
      },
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

  it('finds the grid of a map by its id (M6.2)', () => {
    const all = {
      'zone.a': { mapId: 'map.a', cols: 2, rows: 1, cellSize: 0.5, blockedRuns: packRuns([0, 2]) },
    };
    expect([...(collisionGridOfMap(all, 'map.a')?.blocked ?? [])]).toEqual([1, 1]);
    expect(collisionGridOfMap(all, 'map.b')).toBeNull();
  });
});
