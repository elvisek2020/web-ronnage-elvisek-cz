/**
 * M5.1 scenario fixture of the `events` tests (docs/milestones/M5.1.md §6.5): the M5 open test zone
 * (`inventory-fixture.ts`) with a test invasion (`TEST_EVENTS`), two invented invasion mobs and the
 * module chain `events` needs (ai, skills, effects, progression, inventory). Never the real game
 * content. Internal to the sim package's tests.
 */
import type { EventsContent, Invasion, Mob as MobTemplate } from '@ronnage/content-schema';
import type { EmittedEvent, GameModule } from '../core';
import { aiModule } from '../modules/ai';
import { lampsModule } from '../modules/lamps';
import { branchesModule } from '../modules/branches';
import { combatModule } from '../modules/combat';
import { effectsModule } from '../modules/effects';
import { eventsModule } from '../modules/events';
import { inventoryModule } from '../modules/inventory';
import { movementModule } from '../modules/movement';
import { partyModule } from '../modules/party';
import { presenceModule } from '../modules/presence';
import { progressionModule } from '../modules/progression';
import { gmModule } from '../modules/gm';
import { hazardsModule } from '../modules/hazards';
import { marksModule } from '../modules/marks';
import { skillsModule } from '../modules/skills';
import { spatialModule } from '../modules/spatial';
import { spawnModule } from '../modules/spawn';
import { vitalsModule } from '../modules/vitals';
import { createTestMob, createTestSimulation } from './index';
import { M5_ZONE_ID, m5Content, type M5ContentOptions, type M5World } from './inventory-fixture';
import { autoCommitInventory, type AutoCommitOptions } from './inventory';

/** Every module of the events scenarios (no loot, no aoi: not needed). */
export const EVENTS_MODULES: readonly GameModule[] = [
  spatialModule,
  presenceModule,
  movementModule,
  vitalsModule,
  combatModule,
  spawnModule,
  effectsModule,
  progressionModule,
  partyModule, // D1: progression asks it
  branchesModule,
  skillsModule,
  gmModule,
  hazardsModule,
  marksModule,
  lampsModule,
  aiModule,
  inventoryModule,
  eventsModule,
];

/** Weak invasion mob of the test raid: 30 HP, no defence, a feeble bite. */
export const TEST_RAIDER: MobTemplate = createTestMob({
  id: 'mob.test_raider',
  level: 1,
  stats: { hp: 30, pdef: 0, patk: 1, move_speed: 4 },
  ai: { type: 'aggressive', aggro_range: 6, leash_range: 30 },
  xp: 20,
  sp: 2,
});

/** Tougher invasion mob of wave 2. */
export const TEST_BRUTE: MobTemplate = createTestMob({
  id: 'mob.test_brute',
  level: 1,
  stats: { hp: 60, pdef: 0, patk: 1, move_speed: 3 },
  ai: { type: 'aggressive', aggro_range: 6, leash_range: 30 },
  xp: 40,
  sp: 4,
});

/** Where the test raid's mobs appear (east) and where they march (west, near the zone spawn). */
export const RAID_SPAWN = { x: 100, z: 50 } as const;
export const RAID_TARGET = { x: 40, z: 50 } as const;
/** A quiet corner far from the march (players there are never aggroed). */
export const QUIET = { x: 50, z: 170 } as const;

/**
 * `event.test_raid`: announce 2 s, limit 60 s, wave gap 1 s, interval 10 s, result 3 s, at most 3
 * alive; wave 1 = 2 raiders, wave 2 = 2 raiders + 2 brutes (4 > max_alive: one waits).
 */
export const TEST_RAID: Invasion = {
  id: 'event.test_raid',
  name_key: 'event.test_raid.name',
  zone: M5_ZONE_ID,
  area: 'town',
  target: { ...RAID_TARGET },
  spawn: { center: { ...RAID_SPAWN }, radius: 3 },
  announce_s: 2,
  duration_s: 60,
  wave_gap_s: 1,
  wave_interval_s: 10,
  result_s: 3,
  max_alive: 3,
  waves: [
    { mobs: [{ mob: TEST_RAIDER.id, count: 2 }] },
    {
      mobs: [
        { mob: TEST_RAIDER.id, count: 2 },
        { mob: TEST_BRUTE.id, count: 2 },
      ],
    },
  ],
  contribution: { heal_weight: 0.5 },
  reward: {
    min_share: 0.1,
    hold_s: 30,
    xp: 100,
    sp: 10,
    currency: 50,
    item_chance: 0.5,
    items: [
      { item: 'item.test_draught', weight: 3, qty: 2 },
      { item: 'item.test_cap', weight: 1, qty: 1 },
    ],
  },
};

/** One-wave drill without announcement (`announce_s` 0) and with a guaranteed item. */
export const TEST_DRILL: Invasion = {
  ...TEST_RAID,
  id: 'event.test_drill',
  name_key: 'event.test_drill.name',
  announce_s: 0,
  max_alive: 4,
  waves: [{ mobs: [{ mob: TEST_RAIDER.id, count: 1 }] }],
  reward: {
    ...TEST_RAID.reward,
    item_chance: 1,
    items: [{ item: 'item.test_cap', weight: 1, qty: 1 }],
  },
};

/** The events part of the test content (no boost windows, no schedule: the server's business). */
export const TEST_EVENTS: EventsContent = {
  timezone: 'Europe/Prague',
  invasions: [TEST_RAID, TEST_DRILL],
  xp_boost: { max_factor: 3, manual_max_hours: 72, windows: [] },
  schedule: { invasions: [] },
};

export interface EventsWorldOptions extends M5ContentOptions {
  seed?: number;
  commit?: AutoCommitOptions;
  /** The events part (default `TEST_EVENTS`); null = a bundle without it. */
  events?: EventsContent | null;
}

/** A simulation with the events modules, the fake InventoryService and an event log. */
export function eventsWorld(options: EventsWorldOptions = {}): M5World {
  const base = m5Content({ ...options, mobs: [TEST_RAIDER, TEST_BRUTE, ...(options.mobs ?? [])] });
  const events = options.events === undefined ? TEST_EVENTS : options.events;
  const content = events === null ? base : { ...base, events };
  const sim = createTestSimulation({ modules: EVENTS_MODULES, seed: options.seed ?? 42, content });
  const db = autoCommitInventory(sim, options.commit);
  const log: EmittedEvent[] = [];
  sim.bus.onAny((event) => log.push(event));
  return { sim, db, log };
}
