import {
  encodeGroundRuns,
  encodeHeightField,
  TideGridSchema,
  ZoneMapSchema,
  type Balance,
  type GroundType,
  type Zone,
  type ZoneMap,
  type ZoneTide,
} from '@ronnage/content-schema';
import { floodedKindAt, openTideGround, tideKindAt } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import type { Loaded } from './loaded';
import { compileTideGrid } from './maps/tide-grid';
import { compileTides } from './tide';

const [WIDTH, DEPTH] = [128, 96];
const RULES = {
  ...{ wade_from_m: 0.2, step_mps: { 21: 6, 22: 7.2 } },
  ...{ carry_after_s: 4, ride_mps: 12, along_deg: 60 },
};
const TIDE: ZoneTide = {
  sea_m: [-1, -0.3],
  phases_s: { ebb: 750, rising: 150, flood: 360, falling: 228 },
  ...{ warning_s: 60, current_from_m: -0.8, reach: { full_m: 6, none_m: 30 }, gullies: [] },
};
/** Shoals round (40, 48) with a gully through them; a dune in their middle that the generator painted as shoal too. */
const groundAt = (x: number, z: number): GroundType =>
  Math.hypot(x - 40, z - 48) > 20 ? 'water' : Math.abs(z - 40) < 3 ? 'gully' : 'tideflat';
const heightOf = (x: number, z: number) =>
  Math.hypot(x - 40, z - 56) < 7 ? 0.4 : Math.abs(z - 40) < 3 ? -0.93 : -0.7;

function map(): ZoneMap {
  const types: GroundType[] = ['water', 'tideflat', 'gully'];
  const [cols, rows] = [WIDTH / 4 + 1, DEPTH / 4 + 1];
  return ZoneMapSchema.parse({
    ...{ id: 'map.shoals', source: 'shoals.tmj', width_m: WIDTH, depth_m: DEPTH },
    nav: {
      ...{ cell_size_m: 0.5, cols: WIDTH * 2, rows: DEPTH * 2 },
      blocked_runs: [WIDTH * DEPTH * 4],
    },
    ground: {
      ...{ cell_size_m: 1, cols: WIDTH, rows: DEPTH, palette: types },
      runs: encodeGroundRuns(
        Array.from({ length: WIDTH * DEPTH }, (_, i) =>
          types.indexOf(groundAt((i % WIDTH) + 0.5, Math.floor(i / WIDTH) + 0.5)),
        ),
      ),
    },
    ...{ spawns: [], areas: [], props: [] },
    height: encodeHeightField(
      Array.from({ length: cols * rows }, (_, i) =>
        heightOf((i % cols) * 4, Math.floor(i / cols) * 4),
      ),
      { cols, rows },
    ),
  });
}

describe('the layer of the tide', () => {
  const shoals = map();
  const tide = compileTideGrid(shoals, TIDE, RULES)!;
  const ground = openTideGround({ ...shoals, tide }, TIDE, RULES)!;
  const everywhere = Array.from({ length: WIDTH * DEPTH }, (_, i) => ({
    x: (i % WIDTH) + 0.5,
    z: Math.floor(i / WIDTH) + 0.5,
  }));

  it('is the shape the schema takes, small, and the game opens it', () => {
    expect(TideGridSchema.safeParse(tide).error).toBeUndefined();
    expect(ZoneMapSchema.safeParse({ ...shoals, tide }).error).toBeUndefined();
    expect(JSON.stringify(tide).length).toBeLessThan(6000);
  });

  it('marks exactly the bottom that has 20 cm of water over its compiled height at high tide', () => {
    const wrong = everywhere.filter(({ x, z }) => {
      const depth = -1 + 0.7 * ground.riseAt(x, z) - ground.heightAt(x, z);
      const isBottom = groundAt(x, z) !== 'water';
      return (tideKindAt(ground, x, z) !== 'none') !== (isBottom && depth >= 0.2);
    });
    expect(wrong).toEqual([]);
    expect(floodedKindAt(ground, { share: 1 }, 50, 40.5)).toBe('gully');
    expect(floodedKindAt(ground, { share: 1 }, 50, 50)).toBe('shoal');
    // The dune, and the slope down from it where the water is shallow.
    for (const z of [50, 56, 62]) expect(tideKindAt(ground, 40, z)).toBe('none');
  });

  it('the sea rises by the distance to the nearest cell of the bottom', () => {
    const cells = everywhere.filter(({ x, z }) => groundAt(x, z) !== 'water');
    for (let x = 0; x < WIDTH; x += 12) {
      for (let z = 0; z < DEPTH; z += 12) {
        const metres = Math.min(...cells.map((c) => Math.hypot(c.x - x - 0.5, c.z - z - 0.5)));
        const t = Math.max(0, Math.min(1, (30 - metres) / 24));
        expect(ground.riseAt(x, z)).toBeCloseTo(t * t * (3 - 2 * t), 1);
      }
    }
    expect(ground.riseAt(40, 48)).toBe(1);
    expect(ground.riseAt(124, 48)).toBe(0);
  });

  it('northwards it fades out, and with it what the water does', () => {
    const reach = { ...TIDE.reach, north_z: [30, 60] as [number, number] };
    const faded = compileTideGrid(shoals, { ...TIDE, reach }, RULES)!;
    const north = openTideGround({ ...shoals, tide: faded }, TIDE, RULES)!;
    expect(north.riseAt(40, 28)).toBe(0);
    expect(north.riseAt(40, 64)).toBe(1);
    expect(tideKindAt(north, 40, 32)).toBe('none');
    expect(tideKindAt(north, 50, 62)).toBe('shoal');
  });

  it('a map without heights or without a bottom has none', () => {
    const { ground: grid, height } = shoals;
    expect(compileTideGrid({ ground: grid }, TIDE, RULES)).toBeNull();
    const dry = { ...grid, runs: [WIDTH * DEPTH, 0] };
    expect(compileTideGrid({ ground: dry, height }, TIDE, RULES)).toBeNull();
  });
});

describe('content with a tide', () => {
  const shoals = map();
  const source = { file: 'x.yaml', lineOf: () => 1 } as unknown as Loaded<Zone>['source'];
  const zone = {
    id: 'zone.shoals',
    map: shoals.id,
    tide: TIDE,
    npcs: [{ route: {} }],
  } as unknown as Zone;
  const run = (change: { zone?: Partial<Zone>; tide?: object | null } = {}) => {
    const movement = { player_speed_mps: 5, run_factor: 1.8 };
    const rules = change.tide === null ? {} : { tide: { ...RULES, ...change.tide } };
    const value = { movement, ...rules } as unknown as Balance;
    const maps = new Map([[shoals.id, shoals]]);
    return compileTides({
      zones: new Map([[zone.id, { value: { ...zone, ...change.zone }, source }]]),
      maps,
      balance: { value, source },
    });
  };

  it('puts the layer into the map, and without a tide leaves the very same map', () => {
    const { issues, maps } = run();
    expect(issues).toEqual([]);
    expect(maps.get(shoals.id)?.tide).toBeDefined();
    expect(run({ zone: { tide: undefined } }).maps.get(shoals.id)).toBe(shoals);
  });

  it('asks for both parts, a bottom, somebody who walks, and steps between walking and running', () => {
    const messages = (change: Parameters<typeof run>[0]) =>
      run(change).issues.map(({ message }) => message);
    expect(messages({ tide: null })).toEqual(['needs `balance.tide`']);
    expect(messages({ zone: { npcs: [] } })).toEqual([expect.stringContaining('`route`')]);
    expect(messages({ zone: { map: undefined } })[0]).toContain('needs a map');
    expect(messages({ tide: { step_mps: { 21: 4, 22: 9.5 } } })).toHaveLength(2);
  });
});
