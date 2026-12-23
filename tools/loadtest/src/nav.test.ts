import { encodeBlockedRuns, type ContentBundle } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import {
  botGridFor,
  BundleZoneError,
  cellIndex,
  farTargetsOf,
  isReachable,
  pickFarTarget,
  pickWalkTarget,
  seededRandom,
} from './nav';

/**
 * 10 x 10 m zone (20 x 20 cells): wall at col 10 (x in [5, 5.5)) without a gap, so the east half
 * is walkable but not reachable from the spawn (2, 2). Plus an open 100 x 100 m zone.
 */
function content(): ContentBundle {
  const cols = 20;
  const blocked = new Uint8Array(cols * cols);
  for (let row = 0; row < cols; row++) blocked[row * cols + 10] = 1;
  return {
    zones: {
      'zone.split': {
        id: 'zone.split',
        name_key: 'zone.split.name',
        map: 'map.split',
        size: { width: 10, depth: 10 },
        spawn_point: { x: 2, z: 2 },
        spawns: [],
        npcs: [],
        areas: [],
      },
      'zone.open': {
        id: 'zone.open',
        name_key: 'zone.open.name',
        size: { width: 100, depth: 100 },
        spawn_point: { x: 50, z: 50 },
        spawns: [],
        npcs: [],
        areas: [],
      },
    },
    maps: {
      'map.split': {
        id: 'map.split',
        source: 'split.tmj',
        width_m: 10,
        depth_m: 10,
        nav: { cell_size_m: 0.5, cols, rows: cols, blocked_runs: encodeBlockedRuns(blocked) },
        ground: { cell_size_m: 1, cols: 10, rows: 10, palette: ['grass'], runs: [100, 0] },
        spawns: [],
        areas: [],
        props: [],
      },
    },
  } as unknown as ContentBundle;
}

describe('botGridFor', () => {
  it('marks only cells connected to the spawn point as reachable', () => {
    const grid = botGridFor(content(), 'zone.split');
    expect(grid).toMatchObject({ cols: 20, rows: 20, cellSize: 0.5, spawn: { x: 2, z: 2 } });
    expect(isReachable(grid, 2, 9)).toBe(true);
    expect(isReachable(grid, 5.2, 2)).toBe(false); // wall
    expect(isReachable(grid, 8, 2)).toBe(false); // walkable, cut off
    expect(isReachable(grid, 10, 10)).toBe(false); // far corner = cell (19, 19), east side
    expect(isReachable(grid, -1, 2)).toBe(false);
  });

  it('treats a zone without a map as open', () => {
    const grid = botGridFor(content(), 'zone.open');
    expect(grid.cols).toBe(200);
    expect(grid.reachable.every((r) => r === 1)).toBe(true);
    expect(cellIndex(grid, 100, 100)).toBe(200 * 200 - 1);
  });

  it('throws for zones or maps the bundle does not know', () => {
    expect(() => botGridFor(content(), 'zone.elsewhere')).toThrow(BundleZoneError);
    const broken = content();
    broken.maps = {};
    expect(() => botGridFor(broken, 'zone.split')).toThrow(/missing map/);
  });
});

describe('pickWalkTarget', () => {
  it('picks reachable points within the radius and at least 3 m away', () => {
    const grid = botGridFor(content(), 'zone.split');
    const random = seededRandom(1);
    for (let i = 0; i < 200; i++) {
      const from = { x: 2.5, z: 5 };
      const target = pickWalkTarget(grid, from, random, { radiusM: 4 });
      expect(isReachable(grid, target.x, target.z)).toBe(true);
      const d = Math.sqrt((target.x - from.x) ** 2 + (target.z - from.z) ** 2);
      if (target.x !== grid.spawn.x || target.z !== grid.spawn.z) {
        expect(d).toBeLessThanOrEqual(4);
        expect(d).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('falls back to the spawn point when nothing is reachable nearby', () => {
    const grid = botGridFor(content(), 'zone.split');
    expect(
      pickWalkTarget(grid, { x: 8, z: 8 }, seededRandom(2), { radiusM: 1.5, minDistanceM: 0 }),
    ).toEqual({
      x: 2,
      z: 2,
    });
  });

  it('is reproducible for a seed', () => {
    const grid = botGridFor(content(), 'zone.open');
    const run = (seed: number) => {
      const random = seededRandom(seed);
      return Array.from({ length: 5 }, () =>
        pickWalkTarget(grid, { x: 50, z: 50 }, random, { radiusM: 30 }),
      );
    };
    expect(run(7)).toEqual(run(7));
    expect(run(7)).not.toEqual(run(8));
  });
});

describe('seededRandom', () => {
  it('returns floats in [0, 1)', () => {
    const random = seededRandom(123);
    for (let i = 0; i < 1000; i++) {
      const value = random();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });
});

describe('far targets (M4.15)', () => {
  it('offers reachable waystones and area centres and prefers far ones', () => {
    const base = content();
    const split = base.zones['zone.split'];
    if (!split) throw new Error('zone expected');
    const zone = {
      ...split,
      waystones: [
        { x: 3, z: 3 },
        { x: 8, z: 8 },
      ],
      areas: [
        { rect: { x: 0, z: 0, width: 2, depth: 4 } },
        { rect: { x: 6, z: 0, width: 2, depth: 2 } },
      ],
    } as unknown as typeof split;
    const bundle = { ...base, zones: { ...base.zones, 'zone.split': zone } };
    // (8, 8) and the second area lie behind the wall.
    const targets = farTargetsOf(bundle, botGridFor(bundle, 'zone.split'));
    expect(targets).toEqual([
      { x: 3, z: 3 },
      { x: 1, z: 2 },
    ]);
    const far = { x: 500, z: 500 };
    const random = seededRandom(1);
    for (let i = 0; i < 20; i++) {
      expect(pickFarTarget([...targets, far], { x: 2, z: 2 }, random)).toBe(far);
    }
    expect(targets).toContain(pickFarTarget(targets, { x: 2, z: 2 }, random));
  });
});
