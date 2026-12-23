/**
 * M5.1 (docs/milestones/M5.1.md §5.3): `checkEvents` rules on hand-made inputs (an open test zone
 * without a map and a walled test zone with a tiny map). The real content/events.yaml is covered by
 * the `checkContent on the real content` test (index.test.ts).
 */
import {
  encodeBlockedRuns,
  EventsContentSchema,
  ItemSchema,
  MobSchema,
  ZoneSchema,
  type Balance,
  type EventsContent,
  type InvasionReward,
  type Item,
  type Mob,
  type Zone,
  type ZoneMap,
} from '@ronnage/content-schema';
import { EVENT_LIMITS } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { checkEvents, isValidTimeZone, type EventsCheckInput } from './events';
import type { Loaded } from './loaded';
import type { YamlFile } from './yaml-file';

const source = (file: string): YamlFile => ({ file, data: null, lineOf: () => undefined });
const loaded = <T>(value: T, file = 'x.yaml'): Loaded<T> => ({ value, source: source(file) });

function mob(id: string, dropTable?: string): Mob {
  return MobSchema.parse({
    id,
    name_key: `${id}.name`,
    level: 1,
    appearance: { model: 'wolf', color: '#808080' },
    stats: {
      hp: 10,
      mp: 0,
      patk: 1,
      pdef: 1,
      matk: 0,
      mdef: 0,
      atk_speed: 1,
      move_speed: 4,
      attack_range: 1.5,
    },
    ai: { type: 'aggressive', aggro_range: 5, leash_range: 20 },
    xp: 1,
    sp: 0,
    respawn_s: 10,
    ...(dropTable ? { drop_table: dropTable } : {}),
  });
}

function item(id: string, stackable: boolean): Item {
  return ItemSchema.parse({
    id,
    name_key: `${id}.name`,
    type: 'material',
    icon: 'junk',
    price: 1,
    stackable,
  });
}

/** 40 x 40 m map (0.5 m cells) with a wall along x 20–21 m from top to bottom. */
function walledMap(): ZoneMap {
  const cols = 80;
  const rows = 80;
  const cells: number[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) cells.push(col >= 40 && col < 42 ? 1 : 0);
  }
  return {
    id: 'map.test_walled',
    source: 'test_walled.tmj',
    width_m: 40,
    depth_m: 40,
    nav: { cell_size_m: 0.5, cols, rows, blocked_runs: encodeBlockedRuns(cells) },
    ground: { cell_size_m: 0.5, cols, rows, palette: ['grass'], runs: [cols * rows, 0] },
    spawns: [],
    areas: [],
    props: [],
  };
}

const TOWN_ZONE: Zone = ZoneSchema.parse({
  id: 'zone.test_town',
  name_key: 'zone.test_town.name',
  size: { width: 100, depth: 100 },
  spawn_point: { x: 20, z: 20 },
  spawns: [],
  npcs: [],
  areas: [
    {
      id: 'town',
      name_key: 'area.test.town',
      kind: 'town',
      rect: { x: 0, z: 0, width: 40, depth: 40 },
    },
    {
      id: 'meadow',
      name_key: 'area.test.meadow',
      kind: 'wild',
      level_range: { min: 1, max: 2 },
      rect: { x: 50, z: 50, width: 20, depth: 20 },
    },
  ],
});

const WALLED_ZONE: Zone = ZoneSchema.parse({
  id: 'zone.test_walled',
  name_key: 'zone.test_walled.name',
  map: 'map.test_walled',
  size: { width: 40, depth: 40 },
  spawn_point: { x: 5, z: 5 },
  spawns: [],
  npcs: [],
  areas: [
    {
      id: 'town',
      name_key: 'area.test.town',
      kind: 'town',
      rect: { x: 0, z: 0, width: 15, depth: 40 },
    },
  ],
});

function invasion(overrides: Record<string, unknown> = {}) {
  return {
    id: 'event.test_raid',
    name_key: 'event.test_raid.name',
    zone: 'zone.test_town',
    area: 'town',
    target: { x: 20, z: 20 },
    spawn: { center: { x: 60, z: 20 }, radius: 3 },
    announce_s: 10,
    duration_s: 300,
    wave_gap_s: 5,
    wave_interval_s: 60,
    result_s: 10,
    max_alive: 5,
    waves: [{ mobs: [{ mob: 'mob.test_raider', count: 3 }] }],
    contribution: { heal_weight: 1 },
    reward: {
      min_share: 0.05,
      hold_s: 60,
      xp: 10,
      sp: 1,
      currency: 5,
      item_chance: 0.5,
      items: [{ item: 'item.test_fur', weight: 1, qty: 3 }],
    },
    ...overrides,
  };
}

function events(overrides: Record<string, unknown> = {}): EventsContent {
  return EventsContentSchema.parse({
    timezone: 'Europe/Prague',
    invasions: [invasion()],
    xp_boost: {
      max_factor: 3,
      manual_max_hours: 72,
      windows: [
        {
          id: 'weekend',
          factor: 2,
          from: { day: 'sat', time: '00:00' },
          to: { day: 'mon', time: '00:00' },
        },
      ],
    },
    schedule: { invasions: [{ event: 'event.test_raid', days: ['sat'], at: '19:00' }] },
    ...overrides,
  });
}

const BALANCE = {
  movement: { max_target_distance_m: 80 },
  inventory: { max_stack: 99 },
  xp_curve: { max_level: 3 },
} as unknown as Balance;

function input(value: EventsContent, invalidIds: string[] = []): EventsCheckInput {
  const mobs = [mob('mob.test_raider'), mob('mob.test_looter', 'drop.test')];
  const items = [item('item.test_fur', true), item('item.test_blade', false)];
  return {
    events: loaded(value, 'events.yaml'),
    mobs: new Map(mobs.map((m) => [m.id, loaded(m)])),
    items: new Map(items.map((i) => [i.id, loaded(i)])),
    zones: new Map([TOWN_ZONE, WALLED_ZONE].map((z) => [z.id, loaded(z)])),
    maps: new Map([['map.test_walled', walledMap()]]),
    balance: BALANCE,
    invalidIds: new Set(invalidIds),
  };
}

const summary = (value: EventsContent, invalidIds: string[] = []) =>
  checkEvents(input(value, invalidIds)).map((issue) => [issue.path, issue.message]);

describe('checkEvents', () => {
  it('accepts a coherent events part', () => {
    expect(summary(events())).toEqual([]);
  });

  it('knows IANA time zones through Intl', () => {
    expect(isValidTimeZone('Europe/Prague')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
    expect(summary(events({ timezone: 'Mars/Olympus' }))).toEqual([
      ['timezone', 'unknown IANA time zone "Mars/Olympus"'],
    ]);
  });

  it('checks zone, town area, target and spawn circle', () => {
    const issues = summary(
      events({
        invasions: [
          invasion({ zone: 'zone.missing' }),
          invasion({ id: 'event.b', area: 'nowhere' }),
          invasion({
            id: 'event.c',
            area: 'meadow',
            target: { x: 55, z: 55 },
            spawn: { center: { x: 90, z: 55 }, radius: 2 },
          }),
          invasion({
            id: 'event.d',
            target: { x: 60, z: 60 },
            spawn: { center: { x: 10, z: 10 }, radius: 2 },
          }),
          invasion({
            id: 'event.e',
            target: { x: 20, z: 20 },
            spawn: { center: { x: 99, z: 99 }, radius: 3 },
          }),
        ],
        schedule: { invasions: [] },
      }),
    );
    expect(issues).toEqual([
      ['invasions.0.zone', 'unknown zones reference "zone.missing"'],
      ['invasions.1.area', 'zone "zone.test_town" has no area "nowhere"'],
      ['invasions.2.area', 'area "meadow" of "zone.test_town" must be kind town (is wild)'],
      ['invasions.3.target', 'target (60, 60) is outside area "town"'],
      ['invasions.3.spawn.center', 'spawn centre must be outside area "town"'],
      [
        'invasions.4.target',
        'target is 114.7 m from the edge of the spawn circle, more than balance movement.max_target_distance_m (80): the mobs could not march',
      ],
    ]);
    // An unknown zone that failed to load is not reported again.
    expect(
      summary(
        events({ invasions: [invasion({ zone: 'zone.broken' })], schedule: { invasions: [] } }),
        ['zone.broken'],
      ),
    ).toEqual([]);
  });

  it('checks walkability and reachability on the zone map', () => {
    const walled = (target: { x: number; z: number }, center: { x: number; z: number }) =>
      invasion({ zone: 'zone.test_walled', target, spawn: { center, radius: 1 } });
    const issues = summary(
      events({
        invasions: [
          walled({ x: 5, z: 5 }, { x: 18, z: 5 }), // ok: same side of the wall
          { ...walled({ x: 5, z: 5 }, { x: 30, z: 5 }), id: 'event.b' }, // behind the wall
          { ...walled({ x: 5, z: 5 }, { x: 20.2, z: 5 }), id: 'event.c' }, // centre in the wall
        ],
        schedule: { invasions: [] },
      }),
    );
    expect(issues).toEqual([
      ['invasions.1.target', 'target is not reachable from the spawn centre'],
      ['invasions.2.spawn.center', 'spawn centre (20.2, 5) is not walkable'],
    ]);
  });

  it('checks waves: mobs exist, have no drop table, max_alive and the wave limit', () => {
    const tooMany = Array.from({ length: EVENT_LIMITS.maxWaves }, () => ({
      mobs: [{ mob: 'mob.test_raider', count: 1 }],
    }));
    const issues = summary(
      events({
        invasions: [
          invasion({
            max_alive: 3,
            waves: [
              {
                mobs: [
                  { mob: 'mob.test_raider', count: 2 },
                  { mob: 'mob.test_looter', count: 2 },
                ],
              },
              { mobs: [{ mob: 'mob.ghost', count: 1 }] },
            ],
          }),
          invasion({ id: 'event.b', waves: tooMany }),
        ],
        schedule: { invasions: [] },
      }),
    );
    expect(issues).toEqual([
      [
        'invasions.0.waves.0.mobs.1.mob',
        'invasion mob must not have a drop_table (no loot from events): "mob.test_looter"',
      ],
      ['invasions.0.waves.1.mobs.0.mob', 'unknown mobs reference "mob.ghost"'],
      ['invasions.0.max_alive', 'max_alive 3 < the largest wave (4 mobs)'],
    ]);
    // The schema already caps waves at 20 = EVENT_LIMITS.maxWaves; the rule guards a drift.
    expect(EVENT_LIMITS.maxWaves).toBe(20);
  });

  it('checks reward items', () => {
    const reward = (items: unknown[], itemChance = 0.5) => ({
      min_share: 0.05,
      hold_s: 60,
      xp: 10,
      sp: 1,
      currency: 5,
      item_chance: itemChance,
      items,
    });
    const issues = summary(
      events({
        invasions: [
          invasion({
            reward: reward([
              { item: 'item.test_blade', weight: 1, qty: 2 },
              { item: 'item.test_fur', weight: 1, qty: 100 },
              { item: 'item.ghost', weight: 1, qty: 1 },
            ]),
          }),
          invasion({ id: 'event.b', reward: reward([], 0.2) }),
          invasion({ id: 'event.c', reward: reward([], 0) }),
        ],
        schedule: { invasions: [] },
      }),
    );
    expect(issues).toEqual([
      ['invasions.0.reward.items.0.qty', '"item.test_blade" is not stackable: qty must be 1'],
      ['invasions.0.reward.items.1.qty', 'qty 100 exceeds balance inventory.max_stack (99)'],
      ['invasions.0.reward.items.2.item', 'unknown items reference "item.ghost"'],
      ['invasions.1.reward.items', 'items must not be empty when item_chance > 0'],
    ]);
  });

  it('M4.16: a reward by level has gold for every level and an item to draw on every level', () => {
    const reward = (gold: number[], items: InvasionReward['items']): InvasionReward => ({
      min_share: 0.02,
      hold_s: 60,
      by_level: { xp_share: 0.04, min_xp: 5, sp_per_xp: 0.1, gold },
      xp: 0,
      sp: 0,
      currency: 0,
      item_chance: 1,
      items,
    });
    const fur = (levels?: { min?: number; max?: number }) => ({
      item: 'item.test_fur' as const,
      weight: 1,
      qty: 1,
      ...(levels ? { levels } : {}),
    });
    const issues = (value: InvasionReward) =>
      summary(events({ invasions: [invasion({ reward: value })], schedule: { invasions: [] } }));
    expect(issues(reward([1, 2, 3], [fur({ max: 1 }), fur({ min: 2 })]))).toEqual([]);
    expect(issues(reward([1, 2], [fur()]))).toEqual([
      ['invasions.0.reward.by_level.gold', 'needs 3 numbers (one per level), has 2'],
    ]);
    expect(issues(reward([1, 2, 3], [fur({ max: 1 }), fur({ min: 3 })]))).toEqual([
      ['invasions.0.reward.items', 'no item for level 2'],
    ]);
    expect(issues(reward([1, 2, 3], [fur({ min: 3, max: 2 }), fur()]))).toEqual([
      ['invasions.0.reward.items.0.levels', 'min must not be above max'],
    ]);
  });

  it('checks duplicate ids, XP boost windows and the schedule', () => {
    const window = (id: string, factor: number, to = { day: 'mon', time: '00:00' }) => ({
      id,
      factor,
      from: { day: 'sat', time: '00:00' },
      to,
    });
    const issues = summary(
      events({
        invasions: [invasion(), invasion(), invasion({ id: 'event.long', duration_s: 86_400 })],
        xp_boost: {
          max_factor: 2,
          manual_max_hours: 1,
          windows: [
            window('weekend', 2),
            window('weekend', 2.5),
            window('empty', 1.5, { day: 'sat', time: '00:00' }),
          ],
        },
        schedule: {
          invasions: [
            { event: 'event.ghost', days: ['sat'], at: '19:00' },
            { event: 'event.test_raid', days: ['sat', 'sun', 'sat'], at: '19:00' },
            { event: 'event.long', days: ['fri'], at: '10:00' },
          ],
        },
      }),
    );
    expect(issues).toEqual([
      ['invasions.1.id', 'duplicate invasion id "event.test_raid"'],
      ['xp_boost.windows.1.id', 'duplicate window id "weekend"'],
      ['xp_boost.windows.1.factor', 'factor 2.5 exceeds xp_boost.max_factor (2)'],
      ['xp_boost.windows.2.to', 'from and to must differ (an empty or a whole-week window)'],
      ['schedule.invasions.0.event', 'unknown invasion "event.ghost"'],
      ['schedule.invasions.1.days.2', 'duplicate day "sat"'],
      [
        'schedule.invasions.2.event',
        '"event.long" lasts 86420 s (announce + duration + result), at least 24 h',
      ],
    ]);
  });
});
