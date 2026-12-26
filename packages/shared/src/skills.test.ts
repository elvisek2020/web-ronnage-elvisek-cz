import type { CombatRules, SkillRules } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import {
  applyModifiers,
  composeModifiers,
  NEUTRAL_FACTORS,
  periodicAmount,
  resolveSkillDamage,
  shieldAmount,
  skillHealAmount,
  type StatFactors,
} from './skills';

/** Combat rules equal to content/balance.yaml `combat` (worked numbers of M7.md §5). */
const combat: CombatRules = {
  range_tolerance_m: 0.5,
  miss_chance: 0.05,
  crit_chance: 0.08,
  crit_multiplier: 1.75,
  damage_variance: 0.15,
  defense_constant: 50,
  min_damage: 1,
  approach_margin_m: 0.3,
  max_target_distance_m: 40,
  repath_interval_ms: 500,
  repath_min_shift_m: 1,
  max_chase_path_m: 60,
  logout_linger_max_s: 30,
};

/** Skill rules equal to content/balance.yaml `skills`. */
const skills: SkillRules = {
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

const rules = { combat, skills };

/** Rolls that neither miss nor crit, with no variance (variance roll 0.5 = factor 1). */
const plain = { miss: 0.5, crit: 0.5, variance: 0.5 };

const factors = (overrides: Partial<StatFactors>): StatFactors => ({
  ...NEUTRAL_FACTORS,
  ...overrides,
});

describe('NEUTRAL_FACTORS', () => {
  it('is all ones and frozen', () => {
    expect(Object.values(NEUTRAL_FACTORS).every((f) => f === 1)).toBe(true);
    expect(Object.keys(NEUTRAL_FACTORS).sort()).toEqual(
      ['atkSpeed', 'matk', 'mdef', 'moveSpeed', 'patk', 'pdef', 'regen'].sort(),
    );
    expect(Object.isFrozen(NEUTRAL_FACTORS)).toBe(true);
  });
});

describe('composeModifiers', () => {
  it('returns neutral factors for no modifiers (a fresh object)', () => {
    const out = composeModifiers([]);
    expect(out).toEqual(NEUTRAL_FACTORS);
    expect(out).not.toBe(NEUTRAL_FACTORS);
    out.patk = 2;
    expect(NEUTRAL_FACTORS.patk).toBe(1);
  });

  it('maps every content stat to its factor key', () => {
    expect(
      composeModifiers([
        { stat: 'patk', factor: 1.1 },
        { stat: 'pdef', factor: 1.2 },
        { stat: 'matk', factor: 1.3 },
        { stat: 'mdef', factor: 1.4 },
        { stat: 'atk_speed', factor: 0.85 },
        { stat: 'move_speed', factor: 0.6 },
        { stat: 'regen', factor: 1.5 },
      ]),
    ).toEqual({
      patk: 1.1,
      pdef: 1.2,
      matk: 1.3,
      mdef: 1.4,
      atkSpeed: 0.85,
      moveSpeed: 0.6,
      regen: 1.5,
    });
  });

  it('multiplies factors of the same stat (buff × debuff)', () => {
    const out = composeModifiers([
      { stat: 'pdef', factor: 1.35 },
      { stat: 'pdef', factor: 1.15 },
      { stat: 'move_speed', factor: 0.5 },
      { stat: 'move_speed', factor: 0.6 },
    ]);
    expect(out.pdef).toBeCloseTo(1.5525, 10);
    expect(out.moveSpeed).toBeCloseTo(0.3, 10);
    expect(out.patk).toBe(1);
  });

  it('clamps the product to the stat bounds (0.1–3, regen 1–3, move_speed ≤ 1.5)', () => {
    const out = composeModifiers([
      { stat: 'patk', factor: 2.5 },
      { stat: 'patk', factor: 2.5 },
      { stat: 'pdef', factor: 0.2 },
      { stat: 'pdef', factor: 0.2 },
      { stat: 'move_speed', factor: 1.4 },
      { stat: 'move_speed', factor: 1.4 },
      { stat: 'regen', factor: 3 },
      { stat: 'regen', factor: 3 },
    ]);
    expect(out.patk).toBe(3);
    expect(out.pdef).toBe(0.1);
    expect(out.moveSpeed).toBe(1.5);
    expect(out.regen).toBe(3);
    // Regen never drops below 1, even from (invalid) slowing factors.
    expect(composeModifiers([{ stat: 'regen', factor: 0.5 }]).regen).toBe(1);
    expect(composeModifiers([{ stat: 'move_speed', factor: 0.01 }]).moveSpeed).toBe(0.1);
  });

  it('ignores non-finite, zero, negative factors and unknown stats', () => {
    const out = composeModifiers([
      { stat: 'patk', factor: Number.NaN },
      { stat: 'pdef', factor: Number.POSITIVE_INFINITY },
      { stat: 'matk', factor: 0 },
      { stat: 'mdef', factor: -2 },
      // @ts-expect-error -- runtime guard against a stat outside MODIFIER_STATS
      { stat: 'luck', factor: 2 },
      { stat: 'atk_speed', factor: 1.2 },
    ]);
    expect(out).toEqual(factors({ atkSpeed: 1.2 }));
  });

  it('does not depend on the order of the modifiers beyond float rounding', () => {
    const a = composeModifiers([
      { stat: 'patk', factor: 1.15 },
      { stat: 'patk', factor: 0.8 },
    ]);
    const b = composeModifiers([
      { stat: 'patk', factor: 0.8 },
      { stat: 'patk', factor: 1.15 },
    ]);
    expect(a.patk).toBeCloseTo(b.patk, 12);
  });
});

describe('applyModifiers', () => {
  const stats = { patk: 20, pdef: 19, matk: 6, mdef: 11, atkSpeed: 1.08, critChance: 0.11 };

  it('returns equal numbers in a copy for neutral factors', () => {
    const out = applyModifiers(stats, NEUTRAL_FACTORS, 0.1);
    expect(out).toEqual(stats);
    expect(out).not.toBe(stats);
  });

  it('scales and rounds the combat stats, copies other fields unchanged', () => {
    // Iron skin: pdef × 1.35, mdef × 1.15.
    const out = applyModifiers(stats, factors({ pdef: 1.35, mdef: 1.15 }), 0.1);
    expect(out).toEqual({ ...stats, pdef: 26, mdef: 13 });
    const all = applyModifiers(stats, factors({ patk: 1.15, matk: 0.5 }), 0.1);
    expect(all.patk).toBe(23);
    expect(all.matk).toBe(3);
    expect(all.critChance).toBe(0.11);
  });

  it('scales atkSpeed to 3 decimals with a floor', () => {
    expect(applyModifiers(stats, factors({ atkSpeed: 0.85 }), 0.1).atkSpeed).toBe(0.918);
    expect(applyModifiers(stats, factors({ atkSpeed: 0.1 }), 0.5).atkSpeed).toBe(0.5);
    // A neutral factor never applies the floor (derivePlayerStats owns that).
    expect(applyModifiers({ ...stats, atkSpeed: 0.05 }, NEUTRAL_FACTORS, 0.1).atkSpeed).toBe(0.05);
  });

  it('leaves absent matk/mdef absent (mob CombatStats without magic numbers)', () => {
    const out = applyModifiers({ patk: 9, pdef: 8, atkSpeed: 1.2 }, factors({ matk: 2 }), 0.1);
    expect(out).toEqual({ patk: 9, pdef: 8, atkSpeed: 1.2 });
    expect('matk' in out).toBe(false);
  });

  it('ignores the moveSpeed and regen factors (fed into movement/vitals elsewhere)', () => {
    expect(applyModifiers(stats, factors({ moveSpeed: 0.5, regen: 2 }), 0.1)).toEqual(stats);
  });

  it('does not mutate its input', () => {
    const input = { ...stats };
    applyModifiers(input, factors({ patk: 2, atkSpeed: 2 }), 0.1);
    expect(input).toEqual(stats);
  });
});

describe('resolveSkillDamage', () => {
  it('R2.4: a share of the health is the same mistake for everybody, whatever the rolls and the numbers say', () => {
    const mark = { school: 'magic', power: 0, scaling: 0, hp_share: 0.25 } as const;
    const lucky = { miss: 0, crit: 0, variance: 1 };
    const of = (maxHp: number, mdef: number) =>
      resolveSkillDamage({ patk: 0, matk: 999 }, { pdef: 0, mdef, maxHp }, mark, lucky, rules);
    expect(of(617, 200)).toEqual({ dmg: 154, crit: false, miss: false });
    expect(of(290, 0)).toEqual({ dmg: 73, crit: false, miss: false });
  });

  const warden = { patk: 20, matk: 6, critChance: 0.11 };
  const mage = { patk: 14, matk: 24 };
  const wolf = { pdef: 8, mdef: 6 };
  const heavyBlow = { school: 'physical' as const, power: 14, scaling: 1.2 };
  const sparkRune = { school: 'magic' as const, power: 16, scaling: 1 };

  it('matches the worked numbers of M7.md §5', () => {
    // (14 + 20 × 1.2) × 50 / 58 = 32.76 -> 33
    expect(resolveSkillDamage(warden, wolf, heavyBlow, plain, rules)).toEqual({
      dmg: 33,
      crit: false,
      miss: false,
    });
    // (16 + 24 × 1) × 50 / 56 = 35.71 -> 36
    expect(resolveSkillDamage(mage, wolf, sparkRune, plain, rules)).toEqual({
      dmg: 36,
      crit: false,
      miss: false,
    });
  });

  it('misses below skills.miss_chance (not combat.miss_chance)', () => {
    const miss = { ...plain, miss: 0.029 };
    expect(resolveSkillDamage(warden, wolf, heavyBlow, miss, rules)).toEqual({
      dmg: 0,
      crit: false,
      miss: true,
    });
    // 0.04 would miss an auto-attack (combat.miss_chance 0.05) but hits with a skill.
    expect(resolveSkillDamage(warden, wolf, heavyBlow, { ...plain, miss: 0.04 }, rules).miss).toBe(
      false,
    );
    expect(resolveSkillDamage(warden, wolf, heavyBlow, { ...plain, miss: 0.03 }, rules).miss).toBe(
      false,
    );
  });

  it('uses the school: physical patk vs pdef, magic matk vs mdef', () => {
    const physical = resolveSkillDamage(
      mage,
      wolf,
      { ...sparkRune, school: 'physical' },
      plain,
      rules,
    );
    // (16 + 14) × 50 / 58 = 25.86 -> 26
    expect(physical.dmg).toBe(26);
    const tough = { pdef: 1000, mdef: 0 };
    // magic ignores pdef: (16 + 24) × 50 / 50 = 40
    expect(resolveSkillDamage(mage, tough, sparkRune, plain, rules).dmg).toBe(40);
  });

  it('crits physical skills with the attacker crit chance, else combat.crit_chance', () => {
    const roll = { ...plain, crit: 0.1 };
    // warden critChance 0.11 > 0.1: crit; 38 × 50/58 × 1.75 = 57.33 -> 57
    expect(resolveSkillDamage(warden, wolf, heavyBlow, roll, rules)).toEqual({
      dmg: 57,
      crit: true,
      miss: false,
    });
    // no own critChance: combat.crit_chance 0.08 < 0.1, no crit
    const { critChance: _ignored, ...noCrit } = warden;
    expect(resolveSkillDamage(noCrit, wolf, heavyBlow, roll, rules).crit).toBe(false);
    expect(resolveSkillDamage(noCrit, wolf, heavyBlow, { ...plain, crit: 0.07 }, rules).crit).toBe(
      true,
    );
  });

  it('crits magic skills with skills.magic_crit_chance only', () => {
    const highCrit = { ...mage, critChance: 0.9 };
    expect(
      resolveSkillDamage(highCrit, wolf, sparkRune, { ...plain, crit: 0.06 }, rules).crit,
    ).toBe(false);
    const crit = resolveSkillDamage(mage, wolf, sparkRune, { ...plain, crit: 0.049 }, rules);
    // 40 × 50/56 × 1.75 = 62.5 -> 63 (Math.round)
    expect(crit).toEqual({ dmg: 63, crit: true, miss: false });
  });

  it('applies the variance spread of combat.damage_variance', () => {
    const low = resolveSkillDamage(
      mage,
      { pdef: 0, mdef: 0 },
      sparkRune,
      { ...plain, variance: 0 },
      rules,
    );
    const high = resolveSkillDamage(
      mage,
      { pdef: 0, mdef: 0 },
      sparkRune,
      { ...plain, variance: 1 },
      rules,
    );
    expect(low.dmg).toBe(34); // 40 × 0.85
    expect(high.dmg).toBe(46); // 40 × 1.15
  });

  it('never deals less than combat.min_damage and clamps negative stats to 0', () => {
    const weak = { patk: -5, matk: -5 };
    const zero = { school: 'magic' as const, power: 0, scaling: 1 };
    expect(resolveSkillDamage(weak, wolf, zero, plain, rules).dmg).toBe(combat.min_damage);
    // negative defence counts as 0: (16 + 24) × 50 / 50 = 40
    expect(resolveSkillDamage(mage, { pdef: -100, mdef: -100 }, sparkRune, plain, rules).dmg).toBe(
      40,
    );
  });

  it('is pure (same input, same output)', () => {
    const a = resolveSkillDamage(
      warden,
      wolf,
      heavyBlow,
      { miss: 0.7, crit: 0.02, variance: 0.3 },
      rules,
    );
    const b = resolveSkillDamage(
      warden,
      wolf,
      heavyBlow,
      { miss: 0.7, crit: 0.02, variance: 0.3 },
      rules,
    );
    expect(a).toEqual(b);
  });
});

describe('skillHealAmount', () => {
  const mending = { power: 10, scaling: 0.5 };

  it('heals power + matk × scaling at a neutral roll', () => {
    // 10 + 24 × 0.5 = 22
    expect(skillHealAmount({ matk: 24 }, mending, 0.5, rules)).toBe(22);
  });

  it('varies by ±heal_variance', () => {
    expect(skillHealAmount({ matk: 24 }, mending, 0, rules)).toBe(20); // 22 × 0.9 = 19.8
    expect(skillHealAmount({ matk: 24 }, mending, 1, rules)).toBe(24); // 22 × 1.1 = 24.2
    const noVariance = { skills: { heal_variance: 0 } };
    expect(skillHealAmount({ matk: 24 }, mending, 0, noVariance)).toBe(22);
  });

  it('never returns less than 0 and treats negative matk as 0', () => {
    expect(skillHealAmount({ matk: -50 }, mending, 0.5, rules)).toBe(10);
    expect(skillHealAmount({ matk: 0 }, { power: 0, scaling: 0 }, 0.5, rules)).toBe(0);
  });

  it('returns 0 for non-finite input', () => {
    expect(skillHealAmount({ matk: Number.NaN }, mending, Number.NaN, rules)).toBe(0);
  });
});

describe('periodicAmount', () => {
  const caster = { patk: 20, matk: 24 };

  it('hot: power + matk × scaling, no defence, no rolls', () => {
    // mending rune hot: 6 + 24 × 0.35 = 14.4 -> 14
    expect(
      periodicAmount('hot', caster, { pdef: 99, mdef: 99 }, { power: 6, scaling: 0.35 }, rules),
    ).toBe(14);
    // second wind (warden matk 6): 9 + 6 × 0.2 = 10.2 -> 10
    expect(
      periodicAmount(
        'hot',
        { patk: 20, matk: 6 },
        { pdef: 0, mdef: 0 },
        { power: 9, scaling: 0.2 },
        rules,
      ),
    ).toBe(10);
    expect(
      periodicAmount(
        'hot',
        { patk: 0, matk: -10 },
        { pdef: 0, mdef: 0 },
        { power: 0, scaling: 1 },
        rules,
      ),
    ).toBe(0);
  });

  it('dot: (power + atk × scaling) × K/(K + def) by school', () => {
    const wolf = { pdef: 8, mdef: 6 };
    // magic: (5 + 24 × 0.5) × 50/56 = 15.18 -> 15
    expect(
      periodicAmount('dot', caster, wolf, { school: 'magic', power: 5, scaling: 0.5 }, rules),
    ).toBe(15);
    // physical: (5 + 20 × 0.5) × 50/58 = 12.93 -> 13
    expect(
      periodicAmount('dot', caster, wolf, { school: 'physical', power: 5, scaling: 0.5 }, rules),
    ).toBe(13);
    // school absent = physical
    expect(periodicAmount('dot', caster, wolf, { power: 5, scaling: 0.5 }, rules)).toBe(13);
  });

  it('dot deals at least combat.min_damage', () => {
    expect(
      periodicAmount(
        'dot',
        { patk: 0, matk: 0 },
        { pdef: 1e6, mdef: 1e6 },
        { power: 0, scaling: 0 },
        rules,
      ),
    ).toBe(combat.min_damage);
  });
});

describe('shieldAmount', () => {
  const caster = { pdef: 120, matk: 121 };
  const effect = { power: 20, scaling: 0.6, stat: 'pdef' as const };

  it('reads the stat the content names, whole points, never less than nothing', () => {
    expect(shieldAmount(caster, effect)).toBe(92);
    // 20 + 72.6
    expect(shieldAmount(caster, { ...effect, stat: 'matk' })).toBe(93);
    expect(shieldAmount({ pdef: -50, matk: 0 }, effect)).toBe(20);
    expect(shieldAmount({ pdef: Number.NaN, matk: 0 }, effect)).toBe(0);
  });
});
