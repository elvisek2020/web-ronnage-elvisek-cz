/**
 * M5 (docs/milestones/M5.md §4.2): `derivePlayerStats` with equipment bonuses. Edge cases on top of
 * the basic case in inventory.test.ts: zero gear = the M4 numbers, attribute factors stay applied
 * before the flat bonus, the attack speed floor, a slowing bonus and level growth.
 */
import { describe, expect, it } from 'vitest';
import { derivePlayerStats } from './formulas';
import { ZERO_GEAR } from './inventory';

const CLS = {
  attributes: { str: 20, dex: 14, con: 18, int: 10, wis: 10, will: 12 },
  base_hp: 120,
  base_mp: 40,
  hp_per_level: 14.5,
  mp_per_level: 4,
  combat: { patk: 16, pdef: 15, matk: 6, mdef: 10, atk_speed: 1, attack_range: 1.8 },
  growth: { patk: 1.6, pdef: 1.4, matk: 0.5, mdef: 0.9 },
};

const RULES = {
  stats: {
    attribute_base: 10,
    hp_per_con: 0.02,
    mp_per_will: 0.02,
    patk_per_str: 0.02,
    pdef_per_con: 0.01,
    matk_per_int: 0.02,
    mdef_per_will: 0.01,
    atk_speed_per_dex: 0.01,
    min_atk_speed: 0.4,
    crit_per_dex: 0.002,
    crit_max: 0.35,
  },
  combat: { crit_chance: 0.08 },
};

describe('derivePlayerStats with gear', () => {
  it('zero gear (or none) gives the M4 numbers at every level', () => {
    for (const level of [1, 5, 20]) {
      expect(derivePlayerStats(CLS, level, RULES, ZERO_GEAR)).toEqual(
        derivePlayerStats(CLS, level, RULES),
      );
    }
  });

  it('adds flat bonuses after the attribute factors (factors do not scale the bonus)', () => {
    const plain = derivePlayerStats(CLS, 4, RULES);
    const geared = derivePlayerStats(CLS, 4, RULES, {
      patk: 9,
      pdef: 7,
      matk: 3,
      mdef: 2,
      atkSpeedPct: 0,
      maxHp: 25,
      maxMp: 15,
    });
    expect(geared).toEqual({
      ...plain,
      patk: plain.patk + 9,
      pdef: plain.pdef + 7,
      matk: plain.matk + 3,
      mdef: plain.mdef + 2,
      maxHp: plain.maxHp + 25,
      maxMp: plain.maxMp + 15,
    });
    expect(geared.critChance).toBe(plain.critChance);
    expect(geared.attackRange).toBe(plain.attackRange);
  });

  it('multiplies the attack speed by (1 + pct / 100), never below min_atk_speed', () => {
    const plain = derivePlayerStats(CLS, 1, RULES);
    expect(derivePlayerStats(CLS, 1, RULES, { ...ZERO_GEAR, atkSpeedPct: 25 }).atkSpeed).toBe(
      Math.round(plain.atkSpeed * 1.25 * 1000) / 1000,
    );
    expect(derivePlayerStats(CLS, 1, RULES, { ...ZERO_GEAR, atkSpeedPct: -50 }).atkSpeed).toBe(
      0.52,
    );
    expect(derivePlayerStats(CLS, 1, RULES, { ...ZERO_GEAR, atkSpeedPct: -100 }).atkSpeed).toBe(
      RULES.stats.min_atk_speed,
    );
    expect(derivePlayerStats(CLS, 1, RULES, { ...ZERO_GEAR, atkSpeedPct: -400 }).atkSpeed).toBe(
      RULES.stats.min_atk_speed,
    );
  });

  it('keeps max HP at least 1', () => {
    const frail = { ...CLS, base_hp: 1, hp_per_level: 0 };
    const rules = { ...RULES, stats: { ...RULES.stats, hp_per_con: -1 } };
    expect(derivePlayerStats(frail, 1, rules, { ...ZERO_GEAR, maxHp: 0 }).maxHp).toBe(1);
  });
});
