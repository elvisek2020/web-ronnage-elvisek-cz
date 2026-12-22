import { describe, expect, it } from 'vitest';
import {
  ConBandRulesSchema,
  CONTENT_FORMAT_VERSION,
  MovementRulesSchema,
  worldGuideOf,
  ZoneAreaSchema,
  ZoneSchema,
} from './index';

/** M4.5 content (docs/milestones/M4.5.md §5): zone areas, con bands, running rules, world guide. */

const issuePaths = (result: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }) =>
  result.error?.issues.map((issue) => issue.path.join('.')) ?? [];

const meadow = {
  id: 'honey_meadow',
  name_key: 'area.test.honey_meadow',
  kind: 'wild',
  level_range: { min: 1, max: 2 },
  rect: { x: 10, z: 10, width: 30, depth: 20 },
} as const;
const town = {
  id: 'town',
  name_key: 'area.test.town',
  kind: 'town',
  rect: { x: 50, z: 20, width: 20, depth: 20 },
} as const;

const zone = {
  id: 'zone.test_vale',
  name_key: 'zone.test_vale.name',
  size: { width: 100, depth: 50 },
  spawn_point: { x: 60, z: 30 },
  spawns: [],
};

const bands = { trivial_max: -5, easy_max: -2, even_max: 1, hard_max: 3 };

describe('content format (M4.10 + M6.2)', () => {
  it('is format 11 (one bump shared by M4.10 and M6.2, after the M4.8 + M5 + M7 bump to 10)', () => {
    expect(CONTENT_FORMAT_VERSION).toBe(11);
  });
});

describe('ZoneAreaSchema', () => {
  it('accepts a wild area with a level range and a town without one', () => {
    expect(ZoneAreaSchema.parse(meadow)).toEqual(meadow);
    expect(ZoneAreaSchema.parse(town).level_range).toBeUndefined();
  });

  it('rejects a town with a level range', () => {
    const result = ZoneAreaSchema.safeParse({ ...town, level_range: { min: 1, max: 3 } });
    expect(issuePaths(result)).toEqual(['level_range']);
  });

  it('rejects min > max, non snake_case ids, unknown kinds and empty rects', () => {
    expect(
      issuePaths(ZoneAreaSchema.safeParse({ ...meadow, level_range: { min: 3, max: 2 } })),
    ).toEqual(['level_range.max']);
    expect(ZoneAreaSchema.safeParse({ ...meadow, id: 'HoneyMeadow' }).success).toBe(false);
    expect(ZoneAreaSchema.safeParse({ ...meadow, kind: 'dungeon' }).success).toBe(false);
    expect(
      ZoneAreaSchema.safeParse({ ...meadow, rect: { ...meadow.rect, width: 0 } }).success,
    ).toBe(false);
    expect(ZoneAreaSchema.safeParse({ ...meadow, extra: 1 }).success).toBe(false);
  });
});

describe('ZoneSchema areas', () => {
  it('defaults areas to an empty list', () => {
    expect(ZoneSchema.parse(zone).areas).toEqual([]);
  });

  it('accepts areas inside the zone in list order', () => {
    const parsed = ZoneSchema.parse({ ...zone, areas: [meadow, town] });
    expect(parsed.areas.map((area) => area.id)).toEqual(['honey_meadow', 'town']);
  });

  it('rejects duplicate area ids', () => {
    const result = ZoneSchema.safeParse({ ...zone, areas: [meadow, { ...town, id: meadow.id }] });
    expect(issuePaths(result)).toEqual(['areas.1.id']);
  });

  it('rejects areas reaching outside the zone', () => {
    const outside = { ...meadow, rect: { x: 90, z: 40, width: 20, depth: 5 } };
    const negative = { ...town, rect: { x: -1, z: 0, width: 5, depth: 5 } };
    expect(issuePaths(ZoneSchema.safeParse({ ...zone, areas: [outside, negative] }))).toEqual([
      'areas.0.rect',
      'areas.1.rect',
    ]);
  });
});

describe('ConBandRulesSchema', () => {
  it('accepts strictly increasing bands', () => {
    expect(ConBandRulesSchema.parse(bands)).toEqual(bands);
  });

  it('rejects bands out of order or equal', () => {
    expect(issuePaths(ConBandRulesSchema.safeParse({ ...bands, easy_max: -6 }))).toEqual([
      'easy_max',
    ]);
    expect(issuePaths(ConBandRulesSchema.safeParse({ ...bands, hard_max: 1 }))).toEqual([
      'hard_max',
    ]);
    expect(ConBandRulesSchema.safeParse({ ...bands, even_max: 0.5 }).success).toBe(false);
    expect(ConBandRulesSchema.safeParse({ ...bands, deadly_min: 4 }).success).toBe(false);
  });
});

describe('MovementRulesSchema running fields', () => {
  const movement = {
    player_speed_mps: 5,
    max_target_distance_m: 80,
    max_path_length_m: 160,
    max_detour_path_length_m: 240,
    snap_radius_m: 2,
    max_search_nodes: 100000,
    search_credit_per_s: 25000,
    search_budget_per_tick: 120000,
    search_nodes_when_busy: 2000,
    max_waypoints: 48,
    run_factor: 1.4,
    run_combat_lockout_s: 4,
    steer_timeout_s: 0.6,
  };

  it('accepts run_factor 1..2 and a lockout >= 0', () => {
    expect(MovementRulesSchema.safeParse(movement).success).toBe(true);
    expect(MovementRulesSchema.safeParse({ ...movement, run_factor: 1 }).success).toBe(true);
    expect(MovementRulesSchema.safeParse({ ...movement, run_combat_lockout_s: 0 }).success).toBe(
      true,
    );
  });

  it('rejects run_factor outside 1..2, a negative lockout and missing fields', () => {
    expect(MovementRulesSchema.safeParse({ ...movement, run_factor: 0.9 }).success).toBe(false);
    expect(MovementRulesSchema.safeParse({ ...movement, run_factor: 2.5 }).success).toBe(false);
    expect(MovementRulesSchema.safeParse({ ...movement, run_combat_lockout_s: -1 }).success).toBe(
      false,
    );
    const { run_factor: _omit, ...withoutRun } = movement;
    expect(MovementRulesSchema.safeParse(withoutRun).success).toBe(false);
  });
});

describe('worldGuideOf', () => {
  it('maps areas in order, finds the town centre and copies the con bands', () => {
    const guide = worldGuideOf({
      zones: {
        'zone.b': { areas: [ZoneAreaSchema.parse(meadow), ZoneAreaSchema.parse(town)] },
        'zone.a': {},
      },
      balance: { ui: { con_bands: bands } },
    });
    expect(Object.keys(guide.zones)).toEqual(['zone.a', 'zone.b']);
    expect(guide.zones['zone.a']).toEqual({
      areas: [],
      town: null,
      waystones: [],
      respawnPoints: [],
    });
    expect(guide.zones['zone.b']).toEqual({
      areas: [
        {
          id: 'honey_meadow',
          nameKey: 'area.test.honey_meadow',
          kind: 'wild',
          levelRange: { min: 1, max: 2 },
          rect: { x: 10, z: 10, width: 30, depth: 20 },
          discover: null,
          vista: null,
        },
        {
          id: 'town',
          nameKey: 'area.test.town',
          kind: 'town',
          levelRange: null,
          rect: { x: 50, z: 20, width: 20, depth: 20 },
          discover: null,
          vista: null,
        },
      ],
      town: { x: 60, z: 30 },
      waystones: [],
      respawnPoints: [],
    });
    expect(guide.conBands).toEqual(bands);
    // No `balance.world` = no travel numbers.
    expect(guide.travel).toBeUndefined();
  });

  it('carries the waystone use radius of balance.world (M6.2)', () => {
    const guide = worldGuideOf({
      zones: {},
      balance: { ui: { con_bands: bands }, world: { waystone_use_radius_m: 6.5 } },
    });
    expect(guide.travel).toEqual({ waystoneUseRadiusM: 6.5 });
  });

  it('serialises to plain JSON (baked into the client build)', () => {
    const guide = worldGuideOf({
      zones: { 'zone.b': { areas: [ZoneAreaSchema.parse(meadow)] } },
      balance: { ui: { con_bands: { ...bands, extra: 1 } as typeof bands } },
    });
    expect(JSON.parse(JSON.stringify(guide))).toEqual(guide);
    expect(guide.conBands).toEqual(bands);
    expect(JSON.stringify(guide)).toContain('"levelRange":{"min":1,"max":2}');
  });
});
