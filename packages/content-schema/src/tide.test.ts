import { describe, expect, it } from 'vitest';
import { PortalSchema } from './portals';
import { tideGuideOf } from './tide-guide';
import { decodeHeightField, encodeHeightField, HeightFieldSchema } from './world';
import { TideGridSchema, TideRulesSchema, ZoneTideSchema } from './tide';

const TIDE = {
  sea_m: [-1, -0.3],
  phases_s: { ebb: 750, rising: 150, flood: 360, falling: 228 },
  warning_s: 60,
  current_from_m: -0.8,
  reach: { full_m: 14, none_m: 75 },
  gullies: [
    {
      id: 'brodec',
      half_m: 6,
      line: [
        [314, 1908],
        [482, 1690],
      ],
    },
  ],
};
const problems = (schema: { safeParse(value: unknown): unknown }, value: unknown): string[] => {
  const { error } = schema.safeParse(value) as {
    error?: { issues: { path: PropertyKey[]; message: string }[] };
  };
  return (error?.issues ?? []).map(({ message, path }) => `${path.join('.')}: ${message}`);
};

describe('zone.tide', () => {
  it('takes the numbers of the design, chain and finds are optional', () => {
    expect(problems(ZoneTideSchema, TIDE)).toEqual([]);
    const chain = {
      line: [
        [258, 1444],
        [304, 1903],
      ],
      tail: [
        [315, 1931],
        [341, 1937],
      ],
    };
    const finds = {
      ids: ['other_boot'],
      places: [{ x: 300, z: 1500 }],
      shelf: { x: 440, z: 1650 },
    };
    expect(problems(ZoneTideSchema, { ...TIDE, chain, finds })).toEqual([]);
  });

  it.each([
    [{ sea_m: [-0.3, -1] }, 'sea_m: low water'],
    [{ current_from_m: -1 }, 'current_from_m: must lie between'],
    [{ warning_s: 750 }, 'warning_s: must be shorter'],
    [{ reach: { full_m: 75, none_m: 14 } }, 'reach.none_m: must be more'],
    [{ reach: { full_m: 1, none_m: 2, north_z: [5, 5] } }, 'reach.north_z: must grow'],
    [{ gullies: [...TIDE.gullies, ...TIDE.gullies] }, 'gullies: duplicate id'],
    [
      { finds: { ids: ['a', 'a'], places: [{ x: 0, z: 0 }], shelf: { x: 0, z: 0 } } },
      'finds.ids: duplicate id',
    ],
  ])('refuses %j', (change, message) => {
    expect(problems(ZoneTideSchema, { ...TIDE, ...change }).join('\n')).toContain(message);
  });
});

describe('balance.tide', () => {
  const RULES = {
    ...{ wade_from_m: 0.2, step_mps: { 21: 6, 22: 7.2 } },
    ...{ carry_after_s: 4, ride_mps: 12, along_deg: 60 },
  };
  it('steps are levels and grow with them', () => {
    expect(problems(TideRulesSchema, RULES)).toEqual([]);
    const steps = (step_mps: object) => problems(TideRulesSchema, { ...RULES, step_mps }).join();
    expect(steps({})).toContain('needs at least one level');
    expect(steps({ x: 6 })).toContain('step_mps.x');
    expect(steps({ 21: 7, 22: 7 })).toContain('must grow with the level');
  });
});

describe('map.tide', () => {
  const GRID = {
    ...{ cell_size_m: 1, cols: 4, rows: 2, runs: [3, 0, 4, 1, 1, 2] },
    rise: { cols: 2, rows: 2, runs: [3, 0, 1, 100] },
  };
  it('runs are pairs that cover the grid, with values of their range', () => {
    expect(problems(TideGridSchema, GRID)).toEqual([]);
    const bad = (runs: number[]) => problems(TideGridSchema, { ...GRID, runs }).join();
    expect(bad([8])).toContain('pairs');
    expect(bad([7, 0])).toContain('runs sum to 7, expected cols * rows = 8');
    expect(bad([8, 3])).toContain('values go from 0 to 2');
    const rise = { ...GRID.rise, runs: [4, 101] };
    expect(problems(TideGridSchema, { ...GRID, rise })[0]).toContain('rise.runs: values go');
  });
});

it('a portal may look like a boat, absent = an arch', () => {
  const portal = {
    ...{ id: 'boat_out', name_key: 'portal.boat_out.name', at: { x: 1, z: 1 } },
    ...{ use_radius_m: 3, arrive: { x: 2, z: 2 }, channel_s: 3 },
  };
  expect(PortalSchema.parse(portal).look).toBeUndefined();
  expect(PortalSchema.parse({ ...portal, look: 'boat' }).look).toBe('boat');
  expect(problems(PortalSchema, { ...portal, look: 'balloon' })).toHaveLength(1);
});

it('encodeHeightField is the inverse of decodeHeightField, for every padding', () => {
  for (const cols of [2, 3, 4]) {
    const heights = Array.from({ length: cols * 2 }, (_, i) => i * 1.37 - 5);
    const field = encodeHeightField(heights, { cols, rows: 2 });
    expect(HeightFieldSchema.safeParse(field).error).toBeUndefined();
    decodeHeightField(field).heights.forEach((h, i) => expect(h).toBeCloseTo(heights[i]!, 2));
  }
});

it('the guide of the client: both parts or none, only the zones with a tide', () => {
  const tide = ZoneTideSchema.parse(TIDE);
  const rules = TideRulesSchema.parse({
    ...{ wade_from_m: 0.2, step_mps: { 21: 6 }, carry_after_s: 4, ride_mps: 12, along_deg: 60 },
  });
  const movement = { player_speed_mps: 5, run_factor: 1.8 };
  const zones = { 'zone.a': { tide }, 'zone.b': {} };
  expect(tideGuideOf({ zones, balance: { movement, tide: rules } })).toEqual({
    ...{ rules, movement: { walkMps: 5, runFactor: 1.8 }, zones: { 'zone.a': tide } },
  });
  expect(tideGuideOf({ zones, balance: { movement } })).toBeNull();
  expect(tideGuideOf({ zones: { 'zone.b': {} }, balance: { movement, tide: rules } })).toBeNull();
  expect(tideGuideOf({})).toBeNull();
});
