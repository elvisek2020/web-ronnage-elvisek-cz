/**
 * M7 room test content (docs/milestones/M7.md §8.5): an open arena with one sturdy passive dummy
 * mob, the test class with five own skills (instant strike, self buff, cast bolt, slowing debuff,
 * a level 5 skill) and a second class with one skill (hotbar `not_class_skill`). Skills miss never
 * (`balance.skills.miss_chance` 0), so the tests are deterministic.
 */
import { type ContentBundle, SkillSchema } from '@ronnage/content-schema';
import { TEST_BALANCE, TEST_CLASS, testMob, zoneContent } from './fixtures';

export const SKILL = {
  strike: 'skill.test_strike',
  guard: 'skill.test_guard',
  bolt: 'skill.test_bolt',
  slow: 'skill.test_slow',
  late: 'skill.test_late',
  spark: 'skill.test_spark',
} as const;

/** Numbers the tests assert on. */
export const SKILL_NUMBERS = {
  strikeRangeM: 3,
  strikeCooldownMs: 4000,
  guardDurationMs: 2000,
  guardPatk: 1.2,
  guardPdef: 1.5,
  boltCastMs: 1000,
  boltCooldownMs: 2000,
  slowDurationMs: 3000,
  gcdMs: TEST_BALANCE.skills.gcd_s * 1000,
} as const;

function skill(input: Record<string, unknown>): ContentBundle['skills'][string] {
  return SkillSchema.parse({
    name_key: `${String(input.id)}.name`,
    desc_key: `${String(input.id)}.desc`,
    icon: 'strike',
    level_required: 1,
    mp_cost: 5,
    cast_time_s: 0,
    ...input,
  });
}

export const TEST_SKILLS: ContentBundle['skills'] = {
  [SKILL.strike]: skill({
    id: SKILL.strike,
    cooldown_s: SKILL_NUMBERS.strikeCooldownMs / 1000,
    range_m: SKILL_NUMBERS.strikeRangeM,
    target: 'enemy',
    effects: [{ kind: 'damage', school: 'physical', power: 30, scaling: 1 }],
  }),
  [SKILL.guard]: skill({
    id: SKILL.guard,
    icon: 'shield',
    cooldown_s: 5,
    range_m: 0,
    target: 'self',
    effects: [
      {
        kind: 'buff',
        modifiers: [
          { stat: 'patk', factor: SKILL_NUMBERS.guardPatk },
          { stat: 'pdef', factor: SKILL_NUMBERS.guardPdef },
        ],
        duration_s: SKILL_NUMBERS.guardDurationMs / 1000,
      },
    ],
  }),
  [SKILL.bolt]: skill({
    id: SKILL.bolt,
    icon: 'spark',
    cooldown_s: SKILL_NUMBERS.boltCooldownMs / 1000,
    cast_time_s: SKILL_NUMBERS.boltCastMs / 1000,
    range_m: 15,
    target: 'enemy',
    effects: [{ kind: 'damage', school: 'magic', power: 20, scaling: 1 }],
  }),
  [SKILL.slow]: skill({
    id: SKILL.slow,
    icon: 'frost',
    cooldown_s: 3,
    range_m: 15,
    target: 'enemy',
    effects: [
      {
        kind: 'debuff',
        modifiers: [{ stat: 'move_speed', factor: 0.5 }],
        duration_s: SKILL_NUMBERS.slowDurationMs / 1000,
      },
    ],
  }),
  [SKILL.late]: skill({
    id: SKILL.late,
    level_required: 5,
    cooldown_s: 1,
    range_m: 0,
    target: 'self',
    effects: [{ kind: 'heal', power: 5, scaling: 0 }],
  }),
  [SKILL.spark]: skill({
    id: SKILL.spark,
    cooldown_s: 1,
    range_m: 10,
    target: 'enemy',
    effects: [{ kind: 'damage', school: 'magic', power: 5, scaling: 0 }],
  }),
};

/** The test class's skill book order (default bar: attack, sit, strike, guard, bolt). */
export const CLASS_SKILLS = [SKILL.strike, SKILL.guard, SKILL.bolt, SKILL.slow, SKILL.late];
/** Known at level 1 (everything but the level 5 skill), class order. */
export const KNOWN_AT_1 = [SKILL.strike, SKILL.guard, SKILL.bolt, SKILL.slow];
export const OTHER_CLASS_ID = 'class.test_mage';

/** A sturdy passive mob that barely hits back. */
export const DUMMY = testMob('mob.test_dummy', {
  stats: { hp: 3000, patk: 1, pdef: 0, mdef: 0, atk_speed: 0.2, move_speed: 2 },
  respawnS: 2,
});
export const DUMMY_AT = { x: 60, z: 60 } as const;

export const SKILL_ZONE: ContentBundle['zones'][string] = {
  id: 'zone.test_dojo',
  name_key: 'zone.test_dojo.name',
  size: { width: 300, depth: 300 },
  spawn_point: { x: 150, z: 150 },
  spawns: [{ mob: DUMMY.id, count: 1, center: DUMMY_AT, radius: 0 }],
  npcs: [],
  areas: [],
};

/** Content of the M7 room tests. */
export function skillContent(): ContentBundle {
  const base = zoneContent(SKILL_ZONE, {
    balance: { ...TEST_BALANCE, skills: { ...TEST_BALANCE.skills, miss_chance: 0 } },
  });
  return {
    ...base,
    classes: {
      [TEST_CLASS.id]: { ...TEST_CLASS, starting_zone: SKILL_ZONE.id, skills: CLASS_SKILLS },
      [OTHER_CLASS_ID]: {
        ...TEST_CLASS,
        id: OTHER_CLASS_ID,
        starting_zone: SKILL_ZONE.id,
        skills: [SKILL.spark],
      },
    },
    skills: TEST_SKILLS,
    mobs: { [DUMMY.id]: DUMMY },
  };
}

/** The default bar of the test class (M4.18: its skills only). */
export const DEFAULT_BAR = [
  { type: 'skill', id: SKILL.strike },
  { type: 'skill', id: SKILL.guard },
  { type: 'skill', id: SKILL.bolt },
  { type: 'skill', id: SKILL.slow },
  { type: 'skill', id: SKILL.late },
] as const;
