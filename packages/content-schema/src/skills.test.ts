import { describe, expect, it } from 'vitest';
import {
  FRIENDLY_EFFECT_KINDS,
  HOSTILE_EFFECT_KINDS,
  MODIFIER_FACTOR_BOUNDS,
  MODIFIER_STATS,
  MobFleeSchema,
  MobPackCallSchema,
  SKILL_LIMITS,
  SkillEffectSchema,
  SkillRulesSchema,
  SkillSchema,
  StatModifierSchema,
} from './skills';

const issuePaths = (result: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }) =>
  result.error?.issues.map((issue) => issue.path.join('.')) ?? [];

const base = {
  id: 'skill.test_strike',
  name_key: 'skill.test_strike.name',
  desc_key: 'skill.test_strike.desc',
  icon: 'strike',
  level_required: 1,
  mp_cost: 5,
  cooldown_s: 4,
  cast_time_s: 0,
  range_m: 3,
  target: 'enemy',
};

const damage = { kind: 'damage', school: 'physical', power: 10, scaling: 1 };
const heal = { kind: 'heal', power: 10, scaling: 0.5 };
const buff = { kind: 'buff', modifiers: [{ stat: 'pdef', factor: 1.2 }], duration_s: 10 };
const debuff = { kind: 'debuff', modifiers: [{ stat: 'move_speed', factor: 0.5 }], duration_s: 5 };
const dot = { kind: 'dot', school: 'magic', power: 4, scaling: 0.3, ticks: 4, interval_s: 1 };
const hot = { kind: 'hot', power: 4, scaling: 0.3, ticks: 4, interval_s: 2 };
const taunt = { kind: 'taunt', radius_m: 8, max_targets: 3 };

const skill = (extra: object) => ({ ...base, ...extra });
const enemySkill = (...effects: object[]) => skill({ effects });
const selfSkill = (...effects: object[]) => skill({ target: 'self', range_m: 0, effects });
const allySkill = (...effects: object[]) => skill({ target: 'ally', range_m: 18, effects });

describe('SkillEffectSchema (union on kind)', () => {
  it.each([damage, heal, buff, debuff, dot, hot, taunt])('accepts %o', (effect) => {
    const parsed = SkillEffectSchema.parse(effect);
    expect(parsed.kind).toBe(effect.kind);
    expect(parsed.on).toBe('target');
  });

  it('rejects unknown kinds and extra keys', () => {
    expect(SkillEffectSchema.safeParse({ kind: 'stun', duration_s: 1 }).success).toBe(false);
    expect(issuePaths(SkillEffectSchema.safeParse({ ...damage, crit: true }))).toEqual(['']);
    expect(SkillEffectSchema.safeParse({ ...heal, school: 'magic' }).success).toBe(false);
  });

  it('fills debuff defaults (no modifiers, no root) and needs one of them', () => {
    const rooted = SkillEffectSchema.parse({ kind: 'debuff', root: true, duration_s: 2 });
    expect(rooted).toMatchObject({ modifiers: [], root: true });
    const slowed = SkillEffectSchema.parse(debuff);
    expect(slowed).toMatchObject({ root: false });
    expect(issuePaths(SkillEffectSchema.safeParse({ kind: 'debuff', duration_s: 2 }))).toEqual([
      'modifiers',
    ]);
  });

  it('bounds numbers of every kind', () => {
    expect(SkillEffectSchema.safeParse({ ...damage, scaling: 5.1 }).success).toBe(false);
    expect(SkillEffectSchema.safeParse({ ...damage, power: -1 }).success).toBe(false);
    expect(SkillEffectSchema.safeParse({ ...buff, duration_s: 0 }).success).toBe(false);
    expect(SkillEffectSchema.safeParse({ ...buff, duration_s: 601 }).success).toBe(false);
    expect(SkillEffectSchema.safeParse({ ...buff, modifiers: [] }).success).toBe(false);
    const seven = Array.from({ length: 7 }, () => ({ stat: 'patk', factor: 1.1 }));
    expect(SkillEffectSchema.safeParse({ ...buff, modifiers: seven }).success).toBe(false);
    expect(SkillEffectSchema.safeParse({ ...dot, ticks: 0 }).success).toBe(false);
    expect(SkillEffectSchema.safeParse({ ...dot, ticks: 31 }).success).toBe(false);
    expect(SkillEffectSchema.safeParse({ ...hot, interval_s: 0.4 }).success).toBe(false);
    expect(SkillEffectSchema.safeParse({ ...hot, interval_s: 10.5 }).success).toBe(false);
    expect(SkillEffectSchema.safeParse({ ...hot, ticks: 1.5 }).success).toBe(false);
    expect(SkillEffectSchema.safeParse({ ...taunt, radius_m: 21 }).success).toBe(false);
    expect(SkillEffectSchema.safeParse({ ...taunt, max_targets: 11 }).success).toBe(false);
  });

  it('classifies hostile and friendly kinds disjointly (taunt is neither)', () => {
    expect([...HOSTILE_EFFECT_KINDS].sort()).toEqual(['damage', 'debuff', 'dot', 'interrupt']);
    expect([...FRIENDLY_EFFECT_KINDS].sort()).toEqual([
      'buff',
      'cleanse',
      'heal',
      'hot',
      'mana', // R3
      'shield',
    ]);
    expect(HOSTILE_EFFECT_KINDS.has('taunt')).toBe(false);
    expect(HOSTILE_EFFECT_KINDS.has('dash')).toBe(false);
    expect(FRIENDLY_EFFECT_KINDS.has('taunt')).toBe(false);
  });
});

describe('StatModifierSchema factor bounds', () => {
  const ok = (stat: string, factor: number) =>
    StatModifierSchema.safeParse({ stat, factor }).success;

  it('accepts every stat inside its bounds and rejects exactly 1', () => {
    for (const stat of MODIFIER_STATS) {
      expect(ok(stat, 1), stat).toBe(false);
      expect(ok(stat, 1.2), stat).toBe(true);
    }
  });

  it('uses 0.1–3 for combat stats', () => {
    for (const stat of ['patk', 'pdef', 'matk', 'mdef', 'atk_speed']) {
      expect(ok(stat, MODIFIER_FACTOR_BOUNDS.min), stat).toBe(true);
      expect(ok(stat, MODIFIER_FACTOR_BOUNDS.max), stat).toBe(true);
      expect(ok(stat, 0.09), stat).toBe(false);
      expect(ok(stat, 3.01), stat).toBe(false);
    }
  });

  it('uses 1–3 for regen and 0.1–1.5 for move_speed', () => {
    expect(ok('regen', 0.9)).toBe(false);
    expect(ok('regen', 3)).toBe(true);
    expect(ok('move_speed', 0.1)).toBe(true);
    expect(ok('move_speed', 1.5)).toBe(true);
    expect(ok('move_speed', 1.6)).toBe(false);
    expect(ok('move_speed', 0.05)).toBe(false);
  });

  it('rejects non-numbers, NaN and unknown stats', () => {
    expect(ok('patk', Number.NaN)).toBe(false);
    expect(StatModifierSchema.safeParse({ stat: 'patk', factor: '1.2' }).success).toBe(false);
    expect(ok('luck', 1.2)).toBe(false);
    expect(issuePaths(StatModifierSchema.safeParse({ stat: 'patk', factor: 4 }))).toEqual([
      'factor',
    ]);
  });
});

describe('SkillSchema target and recipient rules', () => {
  it('accepts hostile effects on an enemy skill', () => {
    expect(SkillSchema.safeParse(enemySkill(damage, debuff, dot)).success).toBe(true);
  });

  it('accepts friendly effects on self and ally skills', () => {
    expect(SkillSchema.safeParse(selfSkill(buff, hot, heal)).success).toBe(true);
    expect(SkillSchema.safeParse(allySkill(heal, hot, buff)).success).toBe(true);
  });

  it('rejects friendly effects on an enemy target and hostile effects on friends', () => {
    expect(issuePaths(SkillSchema.safeParse(enemySkill(damage, buff)))).toEqual(['effects.1.kind']);
    expect(issuePaths(SkillSchema.safeParse(allySkill(dot)))).toEqual(['effects.0.kind']);
    expect(issuePaths(SkillSchema.safeParse(selfSkill(debuff)))).toEqual(['effects.0.kind']);
  });

  it('lets a friendly effect land on the caster of an enemy skill (`on: self`)', () => {
    const selfBuff = { ...buff, on: 'self' };
    expect(SkillSchema.safeParse(enemySkill(damage, selfBuff)).success).toBe(true);
    const selfHeal = { ...heal, on: 'self' };
    expect(SkillSchema.safeParse(enemySkill(damage, selfHeal)).success).toBe(true);
  });

  it('never lets a hostile effect land on the caster', () => {
    for (const effect of [damage, debuff, dot]) {
      const result = SkillSchema.safeParse(enemySkill({ ...effect, on: 'self' }));
      expect(issuePaths(result), effect.kind).toEqual(['effects.0.on']);
    }
  });

  it('accepts a taunt on any target (always centred on the caster)', () => {
    expect(SkillSchema.safeParse(selfSkill(taunt, buff)).success).toBe(true);
    expect(SkillSchema.safeParse(enemySkill(damage, taunt)).success).toBe(true);
    expect(SkillSchema.safeParse(allySkill({ ...taunt, on: 'self' })).success).toBe(true);
  });

  it('ties range to the target kind', () => {
    expect(issuePaths(SkillSchema.safeParse({ ...selfSkill(buff), range_m: 2 }))).toEqual([
      'range_m',
    ]);
    expect(issuePaths(SkillSchema.safeParse({ ...allySkill(heal), range_m: 0 }))).toEqual([
      'range_m',
    ]);
  });
});

describe('SkillSchema fields and limits', () => {
  it('needs 1–4 effects', () => {
    expect(SkillSchema.safeParse(enemySkill()).success).toBe(false);
    expect(SkillSchema.safeParse(enemySkill(damage, damage, damage, damage)).success).toBe(true);
    expect(SkillSchema.safeParse(enemySkill(damage, damage, damage, damage, damage)).success).toBe(
      false,
    );
  });

  it('bounds cast time, range and cooldown', () => {
    const at = (extra: object) => SkillSchema.safeParse({ ...enemySkill(damage), ...extra });
    expect(at({ cast_time_s: SKILL_LIMITS.maxCastTimeS }).success).toBe(true);
    expect(at({ cast_time_s: SKILL_LIMITS.maxCastTimeS + 0.1 }).success).toBe(false);
    expect(at({ range_m: SKILL_LIMITS.maxRangeM }).success).toBe(true);
    expect(at({ range_m: SKILL_LIMITS.maxRangeM + 1 }).success).toBe(false);
    expect(at({ cooldown_s: SKILL_LIMITS.maxCooldownS }).success).toBe(true);
    expect(at({ cooldown_s: SKILL_LIMITS.maxCooldownS + 1 }).success).toBe(false);
    expect(at({ cast_time_s: -1 }).success).toBe(false);
  });

  it('checks ids, keys, icon, vfx and integer fields', () => {
    const at = (extra: object) => SkillSchema.safeParse({ ...enemySkill(damage), ...extra });
    expect(at({ id: 'item.test_strike' }).success).toBe(false);
    expect(at({ name_key: 'Name' }).success).toBe(false);
    expect(at({ icon: 'fireball' }).success).toBe(false);
    expect(at({ vfx: 'fire' }).success).toBe(false);
    expect(at({ vfx: 'frost' }).success).toBe(true);
    expect(at({ level_required: 0 }).success).toBe(false);
    expect(at({ mp_cost: 1.5 }).success).toBe(false);
    expect(at({ target: 'ground' }).success).toBe(false);
  });
});

describe('SkillRulesSchema', () => {
  const rules = {
    gcd_s: 1,
    range_tolerance_m: 0.5,
    miss_chance: 0.03,
    magic_crit_chance: 0.05,
    heal_variance: 0.1,
    max_effects_per_entity: 12,
    mob_use_chance: 0.35,
    interrupt_on_damage: false,
    hotbar_slots: 5,
  };

  it('accepts the shipped values and requires every field', () => {
    expect(SkillRulesSchema.safeParse(rules).success).toBe(true);
    const { hotbar_slots: _slots, ...missing } = rules;
    expect(issuePaths(SkillRulesSchema.safeParse(missing))).toEqual(['hotbar_slots']);
  });

  it('bounds every value', () => {
    const at = (extra: object) => SkillRulesSchema.safeParse({ ...rules, ...extra }).success;
    expect(at({ gcd_s: 3.1 })).toBe(false);
    expect(at({ range_tolerance_m: 2.1 })).toBe(false);
    expect(at({ miss_chance: 1.1 })).toBe(false);
    expect(at({ heal_variance: 0.6 })).toBe(false);
    expect(at({ max_effects_per_entity: 0 })).toBe(false);
    expect(at({ max_effects_per_entity: 33 })).toBe(false);
    expect(at({ hotbar_slots: 1 })).toBe(false);
    // R2.1: at most two pages of the client's slot keys.
    expect(at({ hotbar_slots: 21 })).toBe(false);
    expect(at({ hotbar_slots: 20 })).toBe(true);
    expect(at({ hotbar_slots: 5 })).toBe(true);
    expect(at({ interrupt_on_damage: 'no' })).toBe(false);
  });
});

describe('mob AI extensions', () => {
  it('bounds pack_call', () => {
    expect(MobPackCallSchema.safeParse({ radius_m: 10 }).success).toBe(true);
    expect(MobPackCallSchema.safeParse({ radius_m: 0 }).success).toBe(false);
    expect(MobPackCallSchema.safeParse({ radius_m: 31 }).success).toBe(false);
  });

  it('requires the flee speed factor and bounds hp_pct exclusively', () => {
    const flee = { hp_pct: 0.35, distance_m: 8, speed_factor: 1.3 };
    expect(MobFleeSchema.parse(flee)).toEqual(flee);
    // M4.13: a scare is short (at most 12 m), so the fight is never lost.
    expect(MobFleeSchema.safeParse({ ...flee, distance_m: 13 }).success).toBe(false);
    expect(MobFleeSchema.safeParse({ hp_pct: 0.35, distance_m: 8 }).success).toBe(false);
    expect(MobFleeSchema.safeParse({ ...flee, hp_pct: 0 }).success).toBe(false);
    expect(MobFleeSchema.safeParse({ ...flee, hp_pct: 1 }).success).toBe(false);
    expect(MobFleeSchema.safeParse({ ...flee, distance_m: 41 }).success).toBe(false);
    const fast = { hp_pct: 0.3, distance_m: 10, speed_factor: 2.1 };
    expect(MobFleeSchema.safeParse(fast).success).toBe(false);
  });
});
