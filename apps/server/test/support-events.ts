/**
 * M5.1 test content for the server event tests (zone-events.test.ts, zone-room-events.test.ts):
 * a small open zone with a town area, a weak aggressive invasion mob without a drop table and an
 * `events` part with short drills (own names, not the real content/events.yaml).
 */
import type { ContentBundle, EventsContent } from '@ronnage/content-schema';
import { TEST_BALANCE, testMob, zoneContent } from './fixtures';

/** 200 x 200 m open zone (no map: all walkable); the town is the west half. */
export const EVENT_ZONE: ContentBundle['zones'][string] = {
  id: 'zone.test_bastion',
  name_key: 'zone.test_bastion.name',
  size: { width: 200, depth: 200 },
  spawn_point: { x: 60, z: 100 },
  spawns: [],
  npcs: [],
  areas: [
    {
      id: 'town',
      name_key: 'area.test_bastion.town',
      kind: 'town',
      rect: { x: 0, z: 0, width: 100, depth: 200 },
    },
  ],
};

/** Where the invasion mobs appear (radius 0: every mob exactly here) and where they march. */
export const EVENT_SPAWN = { x: 110, z: 100 } as const;
export const EVENT_TARGET = { x: 40, z: 100 } as const;

/** Weak, slow invasion mob: two or three hits of TEST_CLASS kill it, its hits barely hurt. */
export const EVENT_MOB = {
  ...testMob('mob.test_ashling', {
    level: 1,
    stats: { hp: 30, patk: 1, pdef: 0, atk_speed: 0.5, move_speed: 0.5, attack_range: 1.5 },
    ai: { type: 'aggressive', aggro_range: 4, leash_range: 30 },
  }),
  xp: 20,
  sp: 2,
};

export const DRILL_ID = 'event.test_drill' as const;
export const SLOW_ID = 'event.test_siege' as const;
export const ELSEWHERE_ID = 'event.test_elsewhere' as const;
export const DRILL_REWARD = { xp: 40, sp: 4, currency: 15 } as const;

function invasion(
  id: `event.${string}`,
  overrides: Partial<EventsContent['invasions'][number]> = {},
): EventsContent['invasions'][number] {
  return {
    id,
    name_key: `${id}.name`,
    zone: EVENT_ZONE.id,
    area: 'town',
    target: { ...EVENT_TARGET },
    spawn: { center: { ...EVENT_SPAWN }, radius: 0.01 },
    announce_s: 1,
    duration_s: 120,
    wave_gap_s: 1,
    wave_interval_s: 60,
    result_s: 1,
    max_alive: 4,
    waves: [{ mobs: [{ mob: EVENT_MOB.id, count: 2 }] }],
    contribution: { heal_weight: 1 },
    reward: {
      min_share: 0.02,
      hold_s: 60,
      ...DRILL_REWARD,
      item_chance: 0,
      items: [],
    },
    ...overrides,
  };
}

export interface EventsTestOptions {
  /** Daily schedule entry of the drill (`HH:MM`, every weekday), none by default. */
  readonly scheduleAt?: string;
  readonly manualMaxHours?: number;
}

export function testEventsPart(options: EventsTestOptions = {}): EventsContent {
  return {
    timezone: 'Europe/Prague',
    invasions: [
      invasion(DRILL_ID),
      // A long one that never ends by itself in a test (failure / stop / drain cases).
      invasion(SLOW_ID, { announce_s: 0, duration_s: 2, result_s: 1 }),
      invasion(ELSEWHERE_ID, { zone: 'zone.test_far_away' }),
    ],
    xp_boost: {
      max_factor: 3,
      manual_max_hours: options.manualMaxHours ?? 1,
      windows: [
        {
          id: 'weekend',
          factor: 2,
          from: { day: 'sat', time: '00:00' },
          to: { day: 'mon', time: '00:00' },
        },
      ],
    },
    schedule: {
      invasions:
        options.scheduleAt === undefined
          ? []
          : [
              {
                event: DRILL_ID,
                days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
                at: options.scheduleAt,
              },
            ],
    },
  };
}

/** The event zone with TEST_CLASS, the invasion mob and the events part (short corpse time). */
export function eventsTestContent(options: EventsTestOptions = {}): ContentBundle {
  const content = zoneContent(EVENT_ZONE, {
    balance: { ...TEST_BALANCE, spawn: { ...TEST_BALANCE.spawn, corpse_s: 1 } },
  });
  return {
    ...content,
    mobs: { [EVENT_MOB.id]: EVENT_MOB },
    events: testEventsPart(options),
  };
}

/** A weekday instant: Wednesday 2026-12-23 10:00 Prague (no weekend window). */
export const WEEKDAY_MS = Date.parse('2026-12-23T09:00:00Z');
/** Saturday 2026-12-26 00:00 Prague (CET) = the start of the weekend window. */
export const SATURDAY_MS = Date.parse('2026-12-25T23:00:00Z');
