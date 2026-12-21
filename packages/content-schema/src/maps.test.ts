import { describe, expect, it } from 'vitest';
import {
  decodeBlockedRuns,
  decodeGroundRuns,
  encodeBlockedRuns,
  encodeGroundRuns,
  MapId,
  ZoneMapSchema,
  type ZoneMap,
} from './index';

const tinyMap = (): ZoneMap => ({
  id: 'map.tiny',
  source: 'tiny.tmj',
  width_m: 2,
  depth_m: 1,
  nav: { cell_size_m: 0.5, cols: 4, rows: 2, blocked_runs: [3, 2, 3] },
  ground: { cell_size_m: 1, cols: 2, rows: 1, palette: ['grass', 'water'], runs: [1, 0, 1, 1] },
  spawns: [{ kind: 'player_spawn', name: 'start', x: 0.25, z: 0.25 }],
  areas: [{ kind: 'mob_area', name: 'corner', x: 0, z: 0, width: 1, depth: 1 }],
  props: [{ model: 'tree_pine', x: 1.5, z: 0.5, rot: 0, scale: 1 }],
});

describe('blocked runs', () => {
  it('round-trips and starts with a walkable run', () => {
    const cells = [1, 1, 0, 0, 0, 1, 0, 0];
    const runs = encodeBlockedRuns(cells);
    expect(runs).toEqual([0, 2, 3, 1, 2]);
    expect([...decodeBlockedRuns(runs, cells.length)]).toEqual(cells);
    expect(encodeBlockedRuns([0, 0])).toEqual([2]);
  });

  it('rejects runs that do not cover the grid', () => {
    expect(() => decodeBlockedRuns([2, 1], 4)).toThrow(RangeError);
    expect(() => decodeBlockedRuns([5], 4)).toThrow(RangeError);
  });
});

describe('ground runs', () => {
  it('round-trips [length, index] pairs', () => {
    const cells = [2, 2, 0, 1, 1, 1];
    const runs = encodeGroundRuns(cells);
    expect(runs).toEqual([2, 2, 1, 0, 3, 1]);
    expect([...decodeGroundRuns(runs, cells.length)]).toEqual(cells);
  });
});

describe('ZoneMapSchema', () => {
  it('accepts a consistent map and the map id format', () => {
    expect(ZoneMapSchema.safeParse(tinyMap()).success).toBe(true);
    expect(MapId.safeParse('map.greenhollow').success).toBe(true);
    expect(MapId.safeParse('zone.greenhollow').success).toBe(false);
  });

  it('rejects grids that do not cover the map or have a bad run sum', () => {
    const wrongSize = { ...tinyMap(), width_m: 3 };
    expect(ZoneMapSchema.safeParse(wrongSize).success).toBe(false);
    const badRuns = tinyMap();
    badRuns.nav.blocked_runs = [3, 2];
    expect(ZoneMapSchema.safeParse(badRuns).success).toBe(false);
    const badPalette = tinyMap();
    badPalette.ground.runs = [1, 0, 1, 5];
    expect(ZoneMapSchema.safeParse(badPalette).success).toBe(false);
  });
});
