/**
 * M4.20 step R1: the world of the traces. One small zone that has something of every part of the room
 * (people, shop, quests, contracts, waystones, burning ground, an invasion, skills, prey with a sure drop), so
 * every scene shows the messages of all of them in their order. Invented content, never the real one, and
 * nothing that rolls dice about what a player gets.
 */
import type { CompanionRules, ContentBundle } from '@ronnage/content-schema';
import {
  createTestMap,
  createTestSkill,
  TEST_KEEPER_ID,
  TEST_MARK_RULES,
  TEST_TIDE,
  TEST_TEACHER_ID,
  TEST_TRADER_ID,
  testEffect,
  TEST_GUARDIAN_ID,
  withTestBranches,
  withTestCompanion,
  TEST_DREAMER_ID,
  withTestDream,
  withTestEncounter,
  TEST_TRIAL_ID,
  withTestTrial,
  withTestPeople,
  withTestPortals,
  withTestQuestion,
  withTestTeacher,
  withTestQuests,
  withTestTide,
  withTestWalker,
} from '@ronnage/sim/testing';
import { TEST_BALANCE, TEST_CLASS, TEST_ZONE, testContent, testMob } from './fixtures';
import { TEST_BOTS } from './support-bots';
import { testEventsPart } from './support-events';
import { INV_ITEM_TEMPLATES, INV_ITEMS } from './support-room';
import { CLASS_SKILLS, SKILL, TEST_SKILLS } from './support-skills';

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

/** Learned behind the first five skills of the class, at the levels 1 and 2. */
export const NEW_SKILLS = ['skill.test_sweep', 'skill.test_oath'] as const;
/** The same world after a release with two new skills, on a bar of seven places (R2.1). */
export function withNewSkills(content: ContentBundle): ContentBundle {
  const guard = TEST_SKILLS[SKILL.guard]!;
  return {
    ...content,
    balance: {
      ...content.balance,
      skills: { ...content.balance.skills, hotbar_slots: CLASS_SKILLS.length + NEW_SKILLS.length },
    },
    classes: {
      [TEST_CLASS.id]: {
        ...content.classes[TEST_CLASS.id]!,
        skills: [...CLASS_SKILLS, ...NEW_SKILLS],
      },
    },
    skills: {
      ...content.skills,
      ...Object.fromEntries(
        NEW_SKILLS.map((id, i) => [id, { ...guard, id, level_required: i + 1 }]),
      ),
    },
  };
}

/** Announces a blow on the ground every four seconds, burning ground stays behind; else it hardly hurts. */
export const BRUTE: ContentBundle['mobs'][string] = {
  ...testMob('mob.trace_brute', {
    stats: { hp: 400, patk: 1, pdef: 0, atk_speed: 0.5, move_speed: 2 },
    ai: { type: 'aggressive', aggro_range: 5, leash_range: 30 },
  }),
  skills: ['skill.trace_stomp'],
};
/** Two metres from the brute. */
export const AT_BRUTE = { x: 20, z: 52 };
/** The same world with the brute at (20, 50) (R2.1). */
export function withBrute(content: ContentBundle): ContentBundle {
  const { balance } = content;
  return {
    ...withPreyAt(
      { ...content, mobs: { ...content.mobs, [BRUTE.id]: BRUTE } },
      { x: 20, z: 50 },
      BRUTE.id,
    ),
    skills: {
      ...content.skills,
      'skill.trace_stomp': createTestSkill({
        id: 'skill.trace_stomp',
        castTimeS: 1.6,
        cooldownS: 4,
        rangeM: 4,
        ground: {
          shape: { kind: 'circle', r: 2.5 },
          at: 'self',
          leaves: { hazard: 'ember', s: 0.6 },
        },
        effects: [testEffect.damage(20)],
      }),
    },
    balance: {
      ...balance,
      marks: TEST_MARK_RULES,
      skills: { ...balance.skills, mob_use_chance: 1 },
    },
  };
}

/** Strikes hard and mumbles a spell every four seconds that a blow can break (R2.1). */
export const CHANTER: ContentBundle['mobs'][string] = {
  ...testMob('mob.trace_chanter', {
    stats: { hp: 4000, patk: 12, pdef: 0, atk_speed: 1, move_speed: 2 },
    ai: { type: 'aggressive', aggro_range: 5, leash_range: 30 },
  }),
  skills: ['skill.trace_mumble'],
};
export const DUEL_SKILLS = {
  slam: 'skill.trace_slam',
  stance: 'skill.trace_stance',
  snare: 'skill.trace_snare',
} as const;
/** The same world with the chanter at (20, 50) and a class that interrupts, shields itself and lays traps (R2.1). */
export function withChanter(content: ContentBundle): ContentBundle {
  const own = [
    createTestSkill({
      id: DUEL_SKILLS.slam,
      cooldownS: 3,
      rangeM: 3,
      effects: [testEffect.damage(10), { kind: 'interrupt', on: 'target', stagger_s: 1 }],
    }),
    createTestSkill({
      id: DUEL_SKILLS.stance,
      target: 'self',
      cooldownS: 3,
      effects: [
        { kind: 'cleanse', on: 'target', what: ['root'], immune_s: 1 },
        {
          kind: 'shield',
          on: 'target',
          power: 15,
          scaling: 0,
          stat: 'pdef',
          duration_s: 4,
        },
      ],
    }),
    createTestSkill({
      id: DUEL_SKILLS.snare,
      target: 'self',
      cooldownS: 3,
      ground: { shape: { kind: 'circle', r: 2.5 }, at: 'self', arm_s: 0.5, wait_s: 1 },
      effects: [testEffect.damage(10), testEffect.debuff([], 1, true)],
    }),
  ];
  const mumble = createTestSkill({
    id: 'skill.trace_mumble',
    castTimeS: 1.5,
    cooldownS: 4,
    rangeM: 5,
    interruptible: true,
    effects: [testEffect.damage(30)],
  });
  const { balance } = content;
  return {
    ...withPreyAt(
      { ...content, mobs: { ...content.mobs, [CHANTER.id]: CHANTER } },
      { x: 20, z: 50 },
      CHANTER.id,
    ),
    classes: {
      [TEST_CLASS.id]: {
        ...content.classes[TEST_CLASS.id]!,
        skills: Object.values(DUEL_SKILLS),
      },
    },
    skills: {
      ...content.skills,
      ...Object.fromEntries([...own, mumble].map((skill) => [skill.id, skill])),
    },
    balance: {
      ...balance,
      marks: TEST_MARK_RULES,
      skills: { ...balance.skills, mob_use_chance: 1, stagger_immune_s: 8 },
    },
  };
}

/** Stands where it stands, lets everything be done to it and hardly strikes back (R2.2). */
export const POST: ContentBundle['mobs'][string] = testMob('mob.trace_post', {
  ...still,
  stats: { hp: 300, patk: 1, pdef: 0, mdef: 0, atk_speed: 0.2, move_speed: 1 },
});
export const LATE_SKILLS = {
  charge: 'skill.trace_charge',
  finisher: 'skill.trace_finisher',
  oath: 'skill.trace_oath',
  chain: 'skill.trace_chain',
  step: 'skill.trace_step',
  choir: 'skill.trace_choir',
} as const;
/** The same world with two such posts at (20, 50) and (23, 50) and a class with the skills of the levels 16 to 20 (R2.2). */
export function withLateSkills(content: ContentBundle): ContentBundle {
  const area = { kind: 'circle', r: 6, max_targets: 4 } as const;
  const own = [
    createTestSkill({
      id: LATE_SKILLS.charge,
      mpCost: 5,
      cooldownS: 4,
      rangeM: 12,
      effects: [
        { kind: 'dash', on: 'target', min_m: 4, stop_m: 1.6, speed_mps: 18 },
        testEffect.damage(20),
      ],
    }),
    createTestSkill({
      id: LATE_SKILLS.finisher,
      mpCost: 5,
      cooldownS: 4,
      rangeM: 3,
      onlyIf: { hp_below: 0.97 },
      effects: [testEffect.damage(30)],
    }),
    createTestSkill({
      id: LATE_SKILLS.oath,
      target: 'self',
      cooldownS: 20,
      effects: [
        {
          kind: 'buff',
          on: 'target',
          modifiers: [{ stat: 'patk', factor: 1.25 }],
          duration_s: 2,
          area,
        },
        { kind: 'hot', on: 'target', power: 3, scaling: 0, ticks: 2, interval_s: 1, area },
      ],
    }),
    createTestSkill({
      id: LATE_SKILLS.chain,
      cooldownS: 4,
      rangeM: 15,
      effects: [
        {
          kind: 'damage',
          on: 'target',
          school: 'magic',
          power: 20,
          scaling: 0,
          jump: { range_m: 8, shares: [0.7, 0.5] },
        },
      ],
    }),
    createTestSkill({
      id: LATE_SKILLS.step,
      target: 'self',
      cooldownS: 4,
      effects: [{ kind: 'blink', on: 'target', distance_m: 8 }],
    }),
    createTestSkill({
      id: LATE_SKILLS.choir,
      castTimeS: 1,
      cooldownS: 20,
      rangeM: 15,
      ground: {
        shape: { kind: 'circle', r: 5 },
        at: 'target',
        pulses: 3,
        every_s: 1,
        max_targets: 6,
      },
      effects: [testEffect.damage(5)],
    }),
  ];
  const mobs = { ...content.mobs, [POST.id]: POST };
  const posts = withPreyAt({ ...content, mobs }, { x: 20, z: 50 }, POST.id);
  return {
    ...withPreyAt(posts, { x: 23, z: 50 }, POST.id),
    classes: {
      [TEST_CLASS.id]: {
        ...content.classes[TEST_CLASS.id]!,
        skills: Object.values(LATE_SKILLS),
      },
    },
    skills: {
      ...content.skills,
      ...Object.fromEntries(own.map((skill) => [skill.id, skill])),
    },
    balance: { ...content.balance, marks: TEST_MARK_RULES },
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

/** Where today's find lies: 23 December, dry sand beside the herbs' shoal (P1). */
export const FINDS_AT = { x: 80, z: 40 };
/** The same world with a sea that comes and goes: a gully down the middle (x 45–55), shoals beside it, two finds (P1). */
export const withSea = (content: ContentBundle): ContentBundle =>
  // The time of the world comes with the people who walk.
  withTestTide(withCarter(content), TRACE_ZONE_ID, undefined, {
    ...TEST_TIDE,
    finds: { ids: ['boot', 'gull'], places: [FINDS_AT], shelf: { x: 85, z: 45 } },
  });

/** Comes with the flood beside the way into the gully, and goes with the ebb. It hurts nobody. */
export const LANDLORD: ContentBundle['mobs'][string] = {
  ...testMob('mob.trace_landlord', {
    ...still,
    stats: { hp: 4000, patk: 1, pdef: 0, atk_speed: 0.2, move_speed: 1 },
  }),
  rank: 'rare',
};
export const LANDLORD_AT = { x: 70, z: 64 };
/** Within reach of both lamps. */
export const AT_LAMPS = { x: 70, z: 70 };
/** The same sea with what it brings (P3): the landlord, two lamps beside him, and the herbs open only under water. */
export function withVisitors(content: ContentBundle): ContentBundle {
  const zone = content.zones[TRACE_ZONE_ID]!;
  const quests = content.quests!;
  return {
    ...content,
    mobs: { ...content.mobs, [LANDLORD.id]: LANDLORD },
    quests: {
      ...quests,
      objects: quests.objects.map((object) => ({ ...object, under_water: true as const })),
    },
    zones: {
      ...content.zones,
      [zone.id]: {
        ...zone,
        spawns: [
          ...zone.spawns,
          {
            ...{ mob: LANDLORD.id, count: 1, center: LANDLORD_AT, radius: 0 },
            phase: { from: 'flood', to: 'ebb' },
          },
        ],
        lamps: [
          {
            ...{ id: 'trace_lamps', name_key: 'lamp.trace.name' },
            points: [
              { x: 69, z: 71 },
              { x: 71, z: 71 },
            ],
            ...{ use_s: 1, use_radius_m: 3, burn_s: 4 },
            quiets: { mob: LANDLORD.id, skill: SKILL.guard },
          },
        ],
      },
    },
  };
}

/** The fire of a private fight, and the two portals: up beside the herbs, down again ten metres from the fire (R2.4). */
export const FIRE = { x: 24, z: 34 };
export const PORTAL_LOW = { x: 36, z: 56 };
export const PORTAL_HIGH = { x: 24, z: 44 };
/** The same world with a guardian who falls after a dozen blows; the quest that opens both waits at the keeper (R2.4). */
export function withSummit(content: ContentBundle): ContentBundle {
  const { balance } = content;
  const fight = withTestEncounter(
    { ...content, balance: { ...balance, marks: TEST_MARK_RULES } },
    TRACE_ZONE_ID,
    FIRE,
  );
  const guardian = fight.mobs[TEST_GUARDIAN_ID]!;
  return withTestPortals(
    {
      ...fight,
      mobs: {
        ...fight.mobs,
        [guardian.id]: { ...guardian, stats: { ...guardian.stats, hp: 150 } },
      },
    },
    TRACE_ZONE_ID,
    PORTAL_LOW,
    PORTAL_HIGH,
  );
}

/** V1: the summit whose fire is warm ground too, where a fight sleeps (`TEST_DREAM_ID`). The creature stands a few blows. */
export function withDream(content: ContentBundle): ContentBundle {
  const dream = withTestDream(withSummit(content), TRACE_ZONE_ID, FIRE);
  const dreamer = dream.mobs[TEST_DREAMER_ID]!;
  return {
    ...dream,
    mobs: {
      ...dream.mobs,
      [dreamer.id]: { ...dreamer, stats: { ...dreamer.stats, hp: 400 } },
    },
  };
}

/** HN, PV1: the summit whose fire is a stag of stone too, where the trial sleeps (`TEST_TRIAL_ID`): ropes six metres to both sides of it. */
export function withTrial(content: ContentBundle): ContentBundle {
  const trial = withTestTrial(withSummit(content), TRACE_ZONE_ID, FIRE);
  const encounter = trial.encounters![TEST_TRIAL_ID]!;
  const levels = encounter.levels!.map((row) => ({ ...row, hp: 500 }));
  return {
    ...trial,
    encounters: { ...trial.encounters, [TEST_TRIAL_ID]: { ...encounter, levels } },
  };
}

/** What another answer costs in the traces. */
export const CANDLE = INV_ITEMS.hide;

/** R3: who teaches the buttons stands beside the lamp, so that nobody has to walk between the two. */
export const TEACHER = TEST_TEACHER_ID;
/** R3: the fire is the old lamp: its quest asks for an answer, every class has two, another one costs a hide. */
export const withLampQuestion = (content: ContentBundle): ContentBundle =>
  withTestTeacher(
    withTestQuestion(withTestBranches(withSummit(withQuickEnd(content))), CANDLE),
    TRACE_ZONE_ID,
    { x: FIRE.x + 1, z: FIRE.z + 2 },
  );

/**
 * D2: the same world with a companion who sits at (46, 46) and refuses `hollow` (10–30 × 70–90, ten metres round it as well). He turns up 1 s after a whistle, and only
 * one of his kind is out at a time.
 */
export const withCompanion = (
  content: ContentBundle,
  more: Partial<CompanionRules> = {},
): ContentBundle =>
  withTestCompanion(content, TRACE_ZONE_ID, {
    refuses: [{ id: 'hole', areas: ['hollow'] }],
    rules: {
      max_in_zone: 1,
      follow: { near_m: 3, far_m: 5, catch_up: 1.2, lost_m: 40, late_s: 1 },
      ...more,
    },
  });
