/**
 * M4.20 step R1: the world of the traces. One small zone that has something of every part of the room
 * (people, shop, quests, contracts, waystones, burning ground, an invasion, skills, prey with a sure drop), so
 * every scene shows the messages of all of them in their order. Invented content, never the real one, and
 * nothing that rolls dice about what a player gets.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import {
  createTestMap,
  TEST_KEEPER_ID,
  TEST_TRADER_ID,
  withTestPeople,
  withTestQuests,
  withTestWalker,
} from '@ronnage/sim/testing';
import { TEST_BALANCE, TEST_CLASS, TEST_ZONE, testContent, testMob } from './fixtures';
import { TEST_BOTS } from './support-bots';
import { testEventsPart } from './support-events';
import { INV_ITEM_TEMPLATES, INV_ITEMS } from './support-room';
import { CLASS_SKILLS, TEST_SKILLS } from './support-skills';

export const TRACE_ZONE_ID = TEST_ZONE.id;
export const TRADER = TEST_TRADER_ID;
export const KEEPER = TEST_KEEPER_ID;
export const DRILL = 'event.test_drill';

/** Between the two people, in talk range (2.5 m) of both. */
export const BETWEEN = { x: 57, z: 51 };
/** In reach of two points of the herb. */
export const AT_HERBS = { x: 43, z: 52 };
/** Beside the stone everybody knows. */
export const AT_STONE = { x: 50, z: 30 };
export const FAR_STONE = { x: 20, z: 80 };
/** Two metres before the burning ground (x 80–88, z 10–20). */
export const BEFORE_FIRE = { x: 78, z: 15 };
/** In reach of the sturdy dummy, which neither moves nor dies. */
export const AT_DUMMY = { x: 80, z: 60 };
/** In reach of the prey. */
export const AT_PREY = { x: 50, z: 78 };

const still = { ai: { type: 'passive', aggro_range: 0, leash_range: 20 } } as const;
export const DUMMY = testMob('mob.trace_dummy', {
  ...still,
  stats: { hp: 3000, patk: 1, pdef: 0, atk_speed: 0.2, move_speed: 2 },
});
/** Dies of one or two hits and leaves exactly two hides. */
export const PREY: ContentBundle['mobs'][string] = {
  ...testMob('mob.trace_prey', { ...still, stats: { hp: 25, patk: 1, pdef: 0, atk_speed: 0.5 } }),
  drop_table: 'drop.trace_prey',
};
export const RAIDER: ContentBundle['mobs'][string] = {
  ...testMob('mob.test_ashling', {
    stats: { hp: 20, patk: 1, pdef: 0, atk_speed: 0.5, move_speed: 1 },
    ai: { type: 'aggressive', aggro_range: 4, leash_range: 30 },
  }),
};

/** 100 × 100 m of grass with one patch of burning ground. */
const map = createTestMap(
  'map.trace',
  Array.from({ length: 200 }, (_, row) =>
    row >= 20 && row < 40
      ? `${'.'.repeat(160)}${'~'.repeat(16)}${'.'.repeat(24)}`
      : '.'.repeat(200),
  ),
);

function traceContent(): ContentBundle {
  const base = testContent();
  const zone: ContentBundle['zones'][string] = {
    ...TEST_ZONE,
    map: map.id,
    spawns: [
      { mob: DUMMY.id, count: 1, center: { x: 82, z: 60 }, radius: 0 },
      { mob: PREY.id, count: 1, center: { x: 50, z: 80 }, radius: 0 },
    ],
    areas: [
      {
        id: 'town',
        name_key: 'area.trace.town',
        kind: 'town',
        rect: { x: 30, z: 20, width: 40, depth: 45 },
      },
      {
        id: 'hollow',
        name_key: 'area.trace.hollow',
        kind: 'landmark',
        rect: { x: 10, z: 70, width: 20, depth: 20 },
        discover: { xp: 30 },
      },
    ],
    waystones: [
      { id: 'home', name_key: 'waystone.trace.home', x: 50, z: 28, known_by_default: true },
      { id: 'far', name_key: 'waystone.trace.far', x: 20, z: 78, known_by_default: false },
    ],
    respawn_points: [{ id: 'home', area: 'town', point: { x: 50, z: 34 }, waystone: 'home' }],
  };
  const events = testEventsPart();
  const world: ContentBundle = {
    ...base,
    maps: { [map.id]: map },
    zones: { [zone.id]: zone },
    classes: {
      [TEST_CLASS.id]: {
        ...TEST_CLASS,
        skills: CLASS_SKILLS,
        starting_items: [INV_ITEMS.club, INV_ITEMS.buckler, INV_ITEMS.draught, INV_ITEMS.axe],
      },
    },
    skills: TEST_SKILLS,
    items: INV_ITEM_TEMPLATES,
    mobs: { [DUMMY.id]: DUMMY, [PREY.id]: PREY, [RAIDER.id]: RAIDER },
    drop_tables: {
      'drop.trace_prey': {
        id: 'drop.trace_prey',
        groups: [{ chance: 1, items: [{ item: INV_ITEMS.hide, weight: 1, min: 2, max: 2 }] }],
      },
    },
    bots: TEST_BOTS,
    events: {
      ...events,
      invasions: events.invasions
        .filter(({ id }) => id === DRILL)
        .map((drill) => ({
          ...drill,
          zone: zone.id,
          target: { x: 55, z: 45 },
          spawn: { center: { x: 62, z: 40 }, radius: 0.01 },
          reward: { ...drill.reward, item_chance: 0 },
        })),
    },
    balance: {
      ...TEST_BALANCE,
      combat: { ...TEST_BALANCE.combat, miss_chance: 0, crit_chance: 0, damage_variance: 0 },
      skills: { ...TEST_BALANCE.skills, miss_chance: 0, magic_crit_chance: 0 },
      regen: { ...TEST_BALANCE.regen, out_of_combat_s: 2 },
      spawn: { ...TEST_BALANCE.spawn, corpse_s: 1 },
      // Nobody strolls: every line of the state is the doing of the scene.
      ai: { ...TEST_BALANCE.ai, wander_radius_m: 0 },
      hazards: {
        interval_ms: 300,
        release_ms: 400,
        regen_pause_s: 3,
        grace_s: 30,
        grounds: { ember: { hp_pct_per_s: 0.5, path_cost_m: 6 } },
      },
      world: {
        waystone_discover_radius_m: 8,
        waystone_use_radius_m: 5,
        waystone_channel_s: 2,
        waystone_cooldown_s: 10,
        waystone_fee_gold: 0,
        waystone_arrival_ring_m: { min: 2, max: 4 },
        discovery_check_interval_ticks: 5,
      },
    },
  };
  return withTestQuests(
    withTestPeople(world, zone.id, { trader: { x: 58, z: 50 }, keeper: { x: 58, z: 52 } }),
    zone.id,
    { mob: PREY.id },
  );
}

export const TRACE_CONTENT: ContentBundle = traceContent();

const HERD = testMob('mob.trace_herd', { ...still, stats: { hp: 10, patk: 1, pdef: 0 } });
export const RARE: ContentBundle['mobs'][string] = {
  ...testMob('mob.trace_rare', { ...still, stats: { hp: 40, patk: 1, pdef: 0 } }),
  rank: 'rare',
};
export const HERD_ID = HERD.id;
export const RARE_HUNT = 'quest.trace_rare';

/** The same world with a hunt for a rare mob: it comes after two of the herd at (70, 40). */
export function withRareHunt(content: ContentBundle): ContentBundle {
  const zone = content.zones[TRACE_ZONE_ID]!;
  const quests = content.quests!;
  return {
    ...content,
    mobs: { ...content.mobs, [HERD.id]: HERD, [RARE.id]: RARE },
    balance: { ...content.balance, spawn: { ...content.balance.spawn, rare_arrival_s: 0.5 } },
    quests: {
      ...quests,
      quests: [
        ...quests.quests,
        {
          id: RARE_HUNT,
          category: 'side',
          rare_hunt: true,
          min_level: 1,
          giver: KEEPER,
          stages: [{ objectives: [{ id: 'a', kind: 'kill', mobs: [RARE.id], count: 1 }] }],
          rewards: { xp: 10, sp: 1, currency: 1 },
        },
      ],
    },
    zones: {
      ...content.zones,
      [zone.id]: {
        ...zone,
        spawns: [
          ...zone.spawns,
          {
            mob: HERD.id,
            count: 3,
            center: { x: 70, z: 40 },
            radius: 0,
            rare: { mob: RARE.id, chance: 0, after: 2 },
          },
        ],
      },
    },
  };
}

/** The same world with one more creature; a prey is the second of `mob(PREY.id)`. */
export function withPreyAt(
  content: ContentBundle,
  center: { readonly x: number; readonly z: number },
  mob = PREY.id,
): ContentBundle {
  const zone = content.zones[TRACE_ZONE_ID]!;
  const one = { mob, count: 1, center, radius: 0 };
  return {
    ...content,
    zones: { ...content.zones, [zone.id]: { ...zone, spawns: [...zone.spawns, one] } },
  };
}

/** The same world with the times of the game: a fight is over 1.5 s after the last blow once nothing alive fights on. */
export function withQuickEnd(content: ContentBundle): ContentBundle {
  const { balance } = content;
  const regen = { ...balance.regen, out_of_combat_s: 8, fight_over_s: 1.5 };
  return { ...content, balance: { ...balance, regen } };
}

/** The same world with long walks in legs and with skills that walk into range first. */
export function withLongWays(content: ContentBundle): ContentBundle {
  const { balance } = content;
  const route = {
    tile_m: 8,
    direct_length_m: 20,
    max_length_m: 4000,
    leg_min_m: 16,
    leg_s: 3,
    refill_min_m: 6,
    refill_s: 1,
    overlap_m: 3,
  };
  return {
    ...content,
    balance: {
      ...balance,
      movement: { ...balance.movement, route },
      skills: { ...balance.skills, approach_max_s: 5 },
    },
  };
}

/** The same world with a carter on the road along z = 80 (M6.5): at (20, 80) until 0:10 of the game day, then east. */
export const withCarter = (content: ContentBundle): ContentBundle =>
  withTestWalker(content, TRACE_ZONE_ID);
