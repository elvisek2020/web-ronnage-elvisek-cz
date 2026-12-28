/**
 * R2.4 test fixture (docs/modules/encounters.md): an invented private fight with every kind of blow the real one has, the quest that waits
 * for it and two portals, for the sim, the server room and the tools. Never the real game content. Pure data: imports nothing from
 * `./index`.
 */
import type { ContentBundle, Encounter, Mob, Portal, Skill } from '@ronnage/content-schema';
import { TEST_KEEPER_ID } from './npc-fixture';

export const TEST_ENCOUNTER_ID = 'encounter.test_flame';
export const TEST_GUARDIAN_ID = 'mob.test_guardian';
export const TEST_ENCOUNTER_QUEST_ID = 'quest.test_flame';
/** Health of the guardian: his phases end at 700, 350 and 0. */
export const TEST_GUARDIAN_HP = 1000;
/** Radius of the arena around the fire (m). */
export const TEST_ARENA_M = 14;
export const TEST_ENCOUNTER_SKILLS = {
  spark: 'skill.test_flame_spark',
  cinder: 'skill.test_flame_cinder',
  stoke: 'skill.test_flame_stoke',
  breath: 'skill.test_flame_breath',
} as const;
export const TEST_PORTAL_UP = 'test_up';
export const TEST_PORTAL_DOWN = 'test_down';

const skill = (id: `skill.${string}`, rest: Partial<Skill>): Skill => ({
  id,
  name_key: `${id}.name`,
  desc_key: `${id}.desc`,
  icon: 'embers',
  vfx: 'arcane',
  level_required: 1,
  mp_cost: 0,
  cooldown_s: 0,
  cast_time_s: 0,
  range_m: 40,
  target: 'enemy',
  effects: [],
  ...rest,
});
const share = (hp_share: number): Skill['effects'] => [
  { kind: 'damage', on: 'target', school: 'magic', power: 0, scaling: 0, hp_share },
];

const SKILLS: Skill[] = [
  skill(TEST_ENCOUNTER_SKILLS.spark, {
    cast_time_s: 1.8,
    ground: { shape: { kind: 'circle', r: 3 }, at: 'target' },
    effects: share(0.2),
  }),
  skill(TEST_ENCOUNTER_SKILLS.cinder, {
    cast_time_s: 1.8,
    ground: { shape: { kind: 'circle', r: 3 }, at: 'target', leaves: { hazard: 'ember', s: 2 } },
    effects: share(0.1),
  }),
  skill(TEST_ENCOUNTER_SKILLS.stoke, {
    cast_time_s: 3,
    interruptible: true,
    effects: [{ kind: 'heal', on: 'self', power: 60, scaling: 0 }],
  }),
  skill(TEST_ENCOUNTER_SKILLS.breath, {
    cast_time_s: 3.4,
    ground: { shape: { kind: 'ring', inner: 4, r: 30 }, at: 'near', near_m: 9 },
    effects: share(0.45),
  }),
];

const GUARDIAN: Mob = {
  id: TEST_GUARDIAN_ID,
  name_key: `${TEST_GUARDIAN_ID}.name`,
  level: 1,
  rank: 'normal',
  appearance: { model: 'wolf', color: '#808080', scale: 1 },
  stats: {
    hp: TEST_GUARDIAN_HP,
    mp: 0,
    patk: 4,
    pdef: 0,
    matk: 10,
    mdef: 0,
    atk_speed: 0.7,
    move_speed: 3,
    attack_range: 2.4,
  },
  ai: { type: 'passive', aggro_range: 0, leash_range: 40, leash_reset: true },
  xp: 0,
  sp: 0,
  respawn_s: 1,
  skills: [],
};

/** The fire burns at `at`; the guardian stands four metres north of it. */
export function testEncounter(zoneId: `zone.${string}`, at: { x: number; z: number }): Encounter {
  const { spark, cinder, stoke, breath } = TEST_ENCOUNTER_SKILLS;
  return {
    id: TEST_ENCOUNTER_ID,
    name_key: `${TEST_ENCOUNTER_ID}.name`,
    zone: zoneId,
    mob: TEST_GUARDIAN_ID,
    arena: { center: at, radius: TEST_ARENA_M },
    spawn: { at: { x: at.x, z: at.z - 4 }, face: at },
    object: { model: 'fire_bowl', at, use_radius_m: 3 },
    prelude_s: 1,
    phases: [
      {
        id: 'first',
        name_key: `${TEST_ENCOUNTER_ID}.phase.first`,
        until_hp: 0.7,
        every_s: 6,
        moves: [{ skills: [spark], gap_s: 0 }],
      },
      {
        id: 'second',
        name_key: `${TEST_ENCOUNTER_ID}.phase.second`,
        until_hp: 0.35,
        every_s: 6,
        moves: [{ skills: [cinder, cinder], gap_s: 0.4 }],
        special: { skill: stoke, first_s: 1, every_s: 15, broken: { kneel_s: 3, takes: 1.25 } },
      },
      {
        id: 'last',
        name_key: `${TEST_ENCOUNTER_ID}.phase.last`,
        until_hp: 0,
        every_s: 6,
        moves: [{ skills: [spark], gap_s: 0 }],
        special: { skill: breath, first_s: 1, every_s: 12 },
      },
    ],
    hurry: { after_s: 60, factor: 0.5 },
    limit_s: 90,
    absent_s: 5,
    max_running: 2,
  };
}

/** `content` with the fight at `at`, and when it has quests, with one of the keeper that waits for it. */
export function withTestEncounter(
  content: ContentBundle,
  zoneId: `zone.${string}`,
  at: { x: number; z: number },
): ContentBundle {
  const { quests } = content;
  return {
    ...content,
    mobs: { ...content.mobs, [GUARDIAN.id]: GUARDIAN },
    skills: { ...content.skills, ...Object.fromEntries(SKILLS.map((one) => [one.id, one])) },
    encounters: { ...content.encounters, [TEST_ENCOUNTER_ID]: testEncounter(zoneId, at) },
    ...(quests
      ? {
          quests: {
            ...quests,
            quests: [
              ...quests.quests,
              {
                id: TEST_ENCOUNTER_QUEST_ID,
                category: 'side',
                min_level: 1,
                giver: TEST_KEEPER_ID,
                stages: [
                  {
                    objectives: [{ id: 'a', kind: 'encounter', encounter: TEST_ENCOUNTER_ID }],
                  },
                ],
                rewards: { xp: 0, sp: 0, currency: 5 },
              },
            ],
          },
        }
      : {}),
  };
}

export const TEST_DREAM_ID = 'encounter.test_dream';
export const TEST_DREAMER_ID = 'mob.test_dreamer';
export const TEST_DREAM_SKILLS = {
  fall: 'skill.test_dream_fall',
  sweep: 'skill.test_dream_sweep',
  path: 'skill.test_dream_path',
  glow: 'skill.test_dream_glow',
  glowLong: 'skill.test_dream_glow_long',
} as const;
/** V1: a crust lies 10 s, at most three of them, and carries 2 s of a glow that takes 5 % a second. */
export const TEST_HARDENS = { r: 3, s: 10, most: 3 } as const;
export const TEST_GLOW = { hazard: 'ember', hp_pct_per_s: 0.05, s: 2, carries_s: 2 } as const;
export const TEST_CRUST_RULES = {
  breaks_m: 2.5,
  clods: { r: 3, near_m: 6, hop_m: 2 },
} as const;

/** V1: a fight that sleeps, with every shape that leaves a crust and both floods. Its phases end at 500 and 0. */
export function testDream(zoneId: `zone.${string}`, at: { x: number; z: number }): Encounter {
  const { fall, sweep, path, glow, glowLong } = TEST_DREAM_SKILLS;
  const phase = (id: string, until_hp: number, skills: Skill['id'][]) => ({
    ...{ id, name_key: `${TEST_DREAM_ID}.phase.${id}`, until_hp, every_s: 6 },
    moves: skills.map((one) => ({ skills: [one], gap_s: 0 })),
  });
  return {
    ...testEncounter(zoneId, at),
    ...{ id: TEST_DREAM_ID, name_key: `${TEST_DREAM_ID}.name`, mob: TEST_DREAMER_ID },
    object: { model: 'warm_ground', at, use_radius_m: 3 },
    asleep: true,
    phases: [phase('first', 0.5, [fall, glow]), phase('second', 0, [sweep, path, glowLong])],
  };
}

/** `content` with the dream at `at` and the rules of crusts; it needs `balance.marks` and `balance.hazards`. */
export function withTestDream(
  content: ContentBundle,
  zoneId: `zone.${string}`,
  at: { x: number; z: number },
): ContentBundle {
  const { balance } = content;
  if (!balance.marks) throw new Error('withTestDream: no balance.marks');
  const flood = (s: number): Skill['ground'] => ({
    ...{ shape: { kind: 'flood', r: 30 }, at: 'self' },
    glow: { ...TEST_GLOW, s },
  });
  const blow = (shape: NonNullable<Skill['ground']>['shape'], at: 'self' | 'target') =>
    ({
      cast_time_s: 1.8,
      ground: { shape, at, hardens: TEST_HARDENS },
      effects: share(0.2),
    }) satisfies Partial<Skill>;
  const { fall, sweep, path, glow, glowLong } = TEST_DREAM_SKILLS;
  const own = [
    skill(fall, blow({ kind: 'circle', r: 3 }, 'target')),
    skill(sweep, blow({ kind: 'cone', r: 7, deg: 90 }, 'self')),
    skill(path, blow({ kind: 'line', len: 14, w: 3 }, 'self')),
    skill(glow, { cast_time_s: 3.4, ground: flood(TEST_GLOW.s), effects: share(0.18) }),
    skill(glowLong, { cast_time_s: 3.4, ground: flood(2 * TEST_GLOW.s), effects: share(0.18) }),
  ];
  const mob: Mob = { ...GUARDIAN, id: TEST_DREAMER_ID, name_key: `${TEST_DREAMER_ID}.name` };
  return {
    ...content,
    balance: { ...balance, marks: { ...balance.marks, crusts: TEST_CRUST_RULES } },
    mobs: { ...content.mobs, [mob.id]: mob },
    skills: { ...content.skills, ...Object.fromEntries(own.map((one) => [one.id, one])) },
    encounters: { ...content.encounters, [TEST_DREAM_ID]: testDream(zoneId, at) },
  };
}

export const TEST_TRIAL_ID = 'encounter.test_trial';
export const TEST_LISTENER_ID = 'mob.test_listener';
export const TEST_TRIAL_SKILLS = {
  stomp: 'skill.test_trial_stomp',
  walls: 'skill.test_trial_walls',
  wave: 'skill.test_trial_wave',
  fall: 'skill.test_trial_fall',
} as const;
/** HN, PV1: ropes of `testTrial`, each four metres from the middle of its thing: west and east of the fire. */
export const TEST_ROPES = { west: 'test_rope_west', east: 'test_rope_east' } as const;
/** Health of the creature against a caller of level 1, 2 and 3. */
export const TEST_TRIAL_HP = [1000, 1200, 1400] as const;

/**
 * HN, PV1 (ADR 0103): a fight that sleeps with every rule of both trials, each once and with round numbers: a skin that lets a half through and opens for 5 s,
 * two draughts, the level of the caller; first a hush (1 s, then 2 s of listening), from 500 on marks out of two walls. Both ropes hang all the time.
 */
export function testTrial(zoneId: `zone.${string}`, at: { x: number; z: number }): Encounter {
  const { stomp, walls, wave, fall } = TEST_TRIAL_SKILLS;
  const beside = (dx: number, dz: number) => ({ x: at.x + dx, z: at.z + dz });
  return {
    ...testEncounter(zoneId, at),
    ...{ id: TEST_TRIAL_ID, name_key: `${TEST_TRIAL_ID}.name`, mob: TEST_LISTENER_ID },
    object: { model: 'stone_stag', at, use_radius_m: 3 },
    asleep: true,
    draughts: 2,
    level: 'caller',
    levels: TEST_TRIAL_HP.map((hp, i) => ({ level: i + 1, hp, patk: 4, pdef: 0, mdef: 0 })),
    skin: { takes: 0.5, opened: { s: 5, takes: 1.2, kneel_s: 1, shuts_on_mark: true } },
    drops: {
      model: 'chandelier',
      skill: fall,
      ...{ r: 3, use_radius_m: 1, pull_s: 0.8, fall_s: 0.5, again_s: 10, slips_s: 3 },
      places: [
        { id: TEST_ROPES.west, at: beside(-6, 0), rope: beside(-6, 4) },
        { id: TEST_ROPES.east, at: beside(6, 0), rope: beside(6, 4) },
      ],
    },
    phases: [
      {
        id: 'first',
        name_key: `${TEST_TRIAL_ID}.phase.first`,
        until_hp: 0.5,
        every_s: 30,
        moves: [{ skills: [stomp], gap_s: 0 }],
        special: {
          hush: { fade_s: 1, listen_s: 2, forgive_s: 0.3, rest_s: 0, wave },
          ...{ first_s: 4, every_s: 10 },
        },
      },
      {
        id: 'second',
        name_key: `${TEST_TRIAL_ID}.phase.second`,
        until_hp: 0,
        every_s: 6,
        moves: [{ skills: [stomp], gap_s: 0 }],
        special: {
          skill: walls,
          from: [
            { at: beside(-10, -6), face: beside(0, -6) },
            { at: beside(-10, 6), face: beside(0, 6) },
          ],
          ...{ first_s: 1, every_s: 12 },
        },
      },
    ],
  };
}

/** `content` with the trial at `at`; it needs `balance.marks` and `balance.hazards`. */
export function withTestTrial(
  content: ContentBundle,
  zoneId: `zone.${string}`,
  at: { x: number; z: number },
): ContentBundle {
  const { stomp, walls, wave, fall } = TEST_TRIAL_SKILLS;
  const own = [
    skill(stomp, {
      cast_time_s: 1.8,
      ground: { shape: { kind: 'circle', r: 3 }, at: 'target' },
      effects: share(0.2),
    }),
    skill(walls, {
      cast_time_s: 2,
      ground: { shape: { kind: 'line', len: 20, w: 4 }, at: 'self' },
      effects: share(0.3),
    }),
    skill(wave, { effects: share(0.25) }),
    skill(fall, { effects: share(0.05) }),
  ];
  const mob: Mob = { ...GUARDIAN, id: TEST_LISTENER_ID, name_key: `${TEST_LISTENER_ID}.name` };
  return {
    ...content,
    mobs: { ...content.mobs, [mob.id]: mob },
    skills: { ...content.skills, ...Object.fromEntries(own.map((one) => [one.id, one])) },
    encounters: { ...content.encounters, [TEST_TRIAL_ID]: testTrial(zoneId, at) },
  };
}

/** A pair of portals between `low` and `high`, 2 m from where each one ends; the way up asks for `quest`. */
export function testPortals(
  low: { x: number; z: number },
  high: { x: number; z: number },
  quest: Portal['requires'] = { quest: TEST_ENCOUNTER_QUEST_ID },
): Portal[] {
  const beside = ({ x, z }: { x: number; z: number }) => ({ x: x + 2, z });
  const portal = (id: string, at: typeof low, to: typeof low): Portal => ({
    id,
    name_key: `portal.${id}.name`,
    at,
    use_radius_m: 3,
    arrive: beside(to),
    channel_s: 1,
  });
  return [
    { ...portal(TEST_PORTAL_UP, low, high), requires: quest },
    portal(TEST_PORTAL_DOWN, high, low),
  ];
}

/** `content` whose zone has `testPortals`. */
export function withTestPortals(
  content: ContentBundle,
  zoneId: string,
  low: { x: number; z: number },
  high: { x: number; z: number },
): ContentBundle {
  const zone = content.zones[zoneId];
  if (!zone) throw new Error(`withTestPortals: no zone ${zoneId}`);
  const portals = testPortals(low, high);
  return { ...content, zones: { ...content.zones, [zoneId]: { ...zone, portals } } };
}
