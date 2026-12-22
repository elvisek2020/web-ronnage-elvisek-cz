import type { CombatRules, ProgressionRules, StatRules, XpCurve } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import {
  addXp,
  areaAt,
  buildXpTable,
  clampLevel,
  clampXpFactor,
  conBand,
  derivePlayerStats,
  killReward,
  levelDiffXpFactor,
  levelForTotalXp,
  regenPerTick,
  resolveAttack,
  totalXpForLevel,
  type StatClass,
  xpRequired,
  xpToNext,
} from './formulas';

/** Test-only curve; the real one lives in content/balance.yaml. */
const curve: XpCurve = { base: 100, exponent: 2.4, max_level: 20 };

describe('xpToNext', () => {
  it('follows round(base * L^exponent)', () => {
    expect(xpToNext(1, curve)).toBe(100);
    expect(xpToNext(2, curve)).toBe(528);
    expect(xpToNext(10, curve)).toBe(25_119);
    expect(xpToNext(19, curve)).toBe(117_222);
  });

  it('is strictly increasing', () => {
    const table = buildXpTable(curve);
    for (let level = 2; level < table.length; level++) {
      expect(table[level]).toBeGreaterThan(table[level - 1] ?? 0);
    }
  });

  it.each([0, 20, 1.5, -1, Number.NaN])('throws for level %s', (level) => {
    expect(() => xpToNext(level, curve)).toThrow(RangeError);
  });
});

describe('buildXpTable', () => {
  it('has max_level entries with index 0 unused', () => {
    const table = buildXpTable(curve);
    expect(table).toHaveLength(curve.max_level);
    expect(table[0]).toBe(0);
    expect(table[1]).toBe(xpToNext(1, curve));
    expect(table[19]).toBe(xpToNext(19, curve));
  });
});

describe('totalXpForLevel / levelForTotalXp', () => {
  it('are inverse at level boundaries', () => {
    for (let level = 1; level <= curve.max_level; level++) {
      const total = totalXpForLevel(level, curve);
      expect(levelForTotalXp(total, curve)).toBe(level);
      if (level > 1) expect(levelForTotalXp(total - 1, curve)).toBe(level - 1);
    }
  });

  it('starts at level 1 and caps at max_level', () => {
    expect(totalXpForLevel(1, curve)).toBe(0);
    expect(levelForTotalXp(0, curve)).toBe(1);
    expect(levelForTotalXp(99, curve)).toBe(1);
    expect(levelForTotalXp(100, curve)).toBe(2);
    expect(levelForTotalXp(Number.MAX_SAFE_INTEGER, curve)).toBe(curve.max_level);
  });

  it('rejects invalid input', () => {
    expect(() => levelForTotalXp(-1, curve)).toThrow(RangeError);
    expect(() => levelForTotalXp(Number.POSITIVE_INFINITY, curve)).toThrow(RangeError);
    expect(() => totalXpForLevel(21, curve)).toThrow(RangeError);
  });
});

/** Test-only combat rules; the real ones live in content/balance.yaml. */
const rules: CombatRules = {
  range_tolerance_m: 0.5,
  miss_chance: 0.05,
  crit_chance: 0.1,
  crit_multiplier: 2,
  damage_variance: 0.2,
  defense_constant: 50,
  min_damage: 1,
  approach_margin_m: 0.3,
  max_target_distance_m: 40,
  repath_interval_ms: 500,
  repath_min_shift_m: 1,
  max_chase_path_m: 60,
  logout_linger_max_s: 30,
};

/** Rolls that neither miss nor crit, with no variance (variance roll 0.5 = factor 1). */
const plain = { miss: 0.5, crit: 0.5, variance: 0.5 };

describe('resolveAttack', () => {
  it('misses when the miss roll is below miss_chance: no damage, no crit', () => {
    expect(
      resolveAttack({ patk: 100 }, { pdef: 0 }, { ...plain, miss: 0.049, crit: 0 }, rules),
    ).toEqual({ dmg: 0, crit: false, miss: true });
    expect(resolveAttack({ patk: 100 }, { pdef: 0 }, { ...plain, miss: 0.05 }, rules).miss).toBe(
      false,
    );
  });

  it('with pdef 0 deals patk; pdef reduces by K / (K + pdef)', () => {
    expect(resolveAttack({ patk: 40 }, { pdef: 0 }, plain, rules)).toEqual({
      dmg: 40,
      crit: false,
      miss: false,
    });
    // 40 * 50 / (50 + 50) = 20
    expect(resolveAttack({ patk: 40 }, { pdef: 50 }, plain, rules).dmg).toBe(20);
    // 30 * 50 / 80 = 18.75 -> 19
    expect(resolveAttack({ patk: 30 }, { pdef: 30 }, plain, rules).dmg).toBe(19);
  });

  it('crits when the crit roll is below crit_chance (x crit_multiplier)', () => {
    expect(resolveAttack({ patk: 40 }, { pdef: 0 }, { ...plain, crit: 0.099 }, rules)).toEqual({
      dmg: 80,
      crit: true,
      miss: false,
    });
    expect(resolveAttack({ patk: 40 }, { pdef: 0 }, { ...plain, crit: 0.1 }, rules).crit).toBe(
      false,
    );
  });

  it('keeps variance within 1 ± damage_variance', () => {
    expect(resolveAttack({ patk: 100 }, { pdef: 0 }, { ...plain, variance: 0 }, rules).dmg).toBe(
      80,
    );
    expect(
      resolveAttack({ patk: 100 }, { pdef: 0 }, { ...plain, variance: 0.999999 }, rules).dmg,
    ).toBe(120);
    for (let i = 0; i < 100; i++) {
      const { dmg } = resolveAttack(
        { patk: 100 },
        { pdef: 0 },
        { ...plain, variance: i / 100 },
        rules,
      );
      expect(dmg).toBeGreaterThanOrEqual(80);
      expect(dmg).toBeLessThanOrEqual(120);
    }
  });

  it('never deals less than min_damage on a hit (also with patk 0 or negative stats)', () => {
    expect(resolveAttack({ patk: 1 }, { pdef: 1000 }, plain, rules).dmg).toBe(1);
    expect(resolveAttack({ patk: 0 }, { pdef: 0 }, plain, rules).dmg).toBe(1);
    expect(resolveAttack({ patk: -5 }, { pdef: -5 }, plain, rules).dmg).toBe(1);
    expect(resolveAttack({ patk: 1 }, { pdef: 1000 }, plain, { ...rules, min_damage: 3 }).dmg).toBe(
      3,
    );
  });

  it('is a pure function of its inputs', () => {
    const rolls = { miss: 0.3, crit: 0.05, variance: 0.25 };
    expect(resolveAttack({ patk: 33 }, { pdef: 12 }, rolls, rules)).toEqual(
      resolveAttack({ patk: 33 }, { pdef: 12 }, rolls, rules),
    );
    // 33 * 50 / 62 = 26.6129 * (1 + 0.2 * -0.5) = 23.9516 * 2 = 47.9 -> 48
    expect(resolveAttack({ patk: 33 }, { pdef: 12 }, rolls, rules)).toEqual({
      dmg: 48,
      crit: true,
      miss: false,
    });
  });
});

// ---------------------------------------------------------------------------------------------
// M4 (docs/milestones/M4.md §4.3). Fixtures are copies, not the real content files.
// ---------------------------------------------------------------------------------------------

/** Copy of balance.progression.xp_to_next at M4 design time (round(100 * L^2.4), L = 1..19). */
const XP_TABLE = [
  100, 528, 1397, 2786, 4759, 7372, 10672, 14703, 19507, 25119, 31575, 38908, 47148, 56326, 66469,
  77605, 89759, 102957, 117222,
];
const MAX = 20;
const DIFF: ProgressionRules['level_diff_xp'] = {
  free_levels: 2,
  penalty_per_level: 0.25,
  min_factor: 0.1,
};

describe('clampLevel', () => {
  it.each([
    [1, 1],
    [7, 7],
    [20, 20],
    [21, 20],
    [99, 20],
    [0, 1],
    [-5, 1],
    [3.9, 3],
    [Number.NaN, 1],
    [Number.POSITIVE_INFINITY, 1],
    [Number.NEGATIVE_INFINITY, 1],
  ])('clampLevel(%s, 20) = %s', (level, expected) => {
    expect(clampLevel(level, MAX)).toBe(expected);
  });
});

describe('xpRequired', () => {
  it('reads table[level - 1] and is 0 at or above the cap', () => {
    expect(xpRequired(1, XP_TABLE, MAX)).toBe(100);
    expect(xpRequired(2, XP_TABLE, MAX)).toBe(528);
    expect(xpRequired(19, XP_TABLE, MAX)).toBe(117_222);
    expect(xpRequired(20, XP_TABLE, MAX)).toBe(0);
    expect(xpRequired(25, XP_TABLE, MAX)).toBe(0);
  });

  it('matches the generating formula round(100 * L^2.4) = xpToNext', () => {
    for (let level = 1; level < MAX; level++) {
      expect(xpRequired(level, XP_TABLE, MAX)).toBe(xpToNext(level, curve));
    }
  });

  it.each([0, -1, 1.5, Number.NaN])('throws for level %s', (level) => {
    expect(() => xpRequired(level, XP_TABLE, MAX)).toThrow(RangeError);
  });

  it('throws for a table shorter than max_level - 1', () => {
    expect(() => xpRequired(3, [100, 200], MAX)).toThrow(RangeError);
  });
});

describe('levelDiffXpFactor / killReward', () => {
  it('is 1 up to free_levels below the player (and for higher mobs), then -25 % per level', () => {
    expect(levelDiffXpFactor(1, 2, DIFF)).toBe(1);
    expect(levelDiffXpFactor(1, 10, DIFF)).toBe(1);
    expect(levelDiffXpFactor(4, 2, DIFF)).toBe(1);
    expect(levelDiffXpFactor(5, 2, DIFF)).toBe(0.75);
    expect(levelDiffXpFactor(6, 2, DIFF)).toBe(0.5);
    expect(levelDiffXpFactor(7, 2, DIFF)).toBe(0.25);
  });

  it('never drops below min_factor', () => {
    expect(levelDiffXpFactor(8, 2, DIFF)).toBe(0.1);
    expect(levelDiffXpFactor(20, 1, DIFF)).toBe(0.1);
    expect(levelDiffXpFactor(20, 1, { ...DIFF, min_factor: 0 })).toBe(0);
  });

  it('floors XP and SP (grey wolf L2, 40 XP / 3 SP)', () => {
    const wolf = { xp: 40, sp: 3 };
    for (const level of [1, 2, 3, 4]) expect(killReward(wolf, level, 2, DIFF)).toEqual(wolf);
    expect(killReward(wolf, 5, 2, DIFF)).toEqual({ xp: 30, sp: 2 });
    expect(killReward(wolf, 6, 2, DIFF)).toEqual({ xp: 20, sp: 1 });
    expect(killReward(wolf, 8, 2, DIFF)).toEqual({ xp: 4, sp: 0 });
    expect(killReward(wolf, 20, 2, DIFF)).toEqual({ xp: 4, sp: 0 });
  });
});

describe('M5.1: clampXpFactor / killReward with the XP boost', () => {
  it('clamps to 1..maxFactor with one decimal; nonsense means no boost', () => {
    expect(clampXpFactor(2, 3)).toBe(2);
    expect(clampXpFactor(2.04, 3)).toBe(2);
    expect(clampXpFactor(1.55, 3)).toBe(1.6);
    expect(clampXpFactor(5, 3)).toBe(3);
    expect(clampXpFactor(1, 3)).toBe(1);
    expect(clampXpFactor(0.5, 3)).toBe(1);
    expect(clampXpFactor(Number.NaN, 3)).toBe(1);
    expect(clampXpFactor(Number.POSITIVE_INFINITY, 3)).toBe(1);
    // A broken max (below 1, not finite) allows no boost at all.
    expect(clampXpFactor(2, 0.5)).toBe(1);
    expect(clampXpFactor(2, Number.NaN)).toBe(1);
  });

  it('multiplies the XP (after the level modifier), never the SP', () => {
    const wolf = { xp: 40, sp: 3 };
    expect(killReward(wolf, 1, 2, DIFF, 2)).toEqual({ xp: 80, sp: 3 });
    expect(killReward(wolf, 5, 2, DIFF, 2)).toEqual({ xp: 60, sp: 2 });
    expect(killReward(wolf, 1, 2, DIFF, 1.5)).toEqual({ xp: 60, sp: 3 });
    expect(killReward({ xp: 20, sp: 2 }, 1, 2, DIFF, 3)).toEqual({ xp: 60, sp: 2 });
    // Default and neutral factors leave the M4 numbers.
    expect(killReward(wolf, 1, 2, DIFF)).toEqual(wolf);
    expect(killReward(wolf, 1, 2, DIFF, 1)).toEqual(wolf);
    expect(killReward(wolf, 1, 2, DIFF, 0.5)).toEqual(wolf);
    expect(killReward(wolf, 1, 2, DIFF, Number.NaN)).toEqual(wolf);
  });

  it('is exact for one-decimal factors (no floating-point floor loss)', () => {
    expect(killReward({ xp: 45, sp: 0 }, 1, 1, DIFF, 1.4).xp).toBe(63);
    for (let xp = 1; xp <= 500; xp += 1) {
      for (let tenths = 11; tenths <= 30; tenths += 1) {
        const expected = Math.floor((xp * tenths) / 10);
        expect(killReward({ xp, sp: 0 }, 1, 1, DIFF, tenths / 10).xp).toBe(expected);
      }
    }
  });
});

describe('addXp', () => {
  it('adds inside the level without a level-up', () => {
    expect(addXp(1, 0, 40, XP_TABLE, MAX)).toEqual({ level: 1, xp: 40, gained: 0 });
    expect(addXp(1, 40, 59, XP_TABLE, MAX)).toEqual({ level: 1, xp: 99, gained: 0 });
    expect(addXp(3, 10, 0, XP_TABLE, MAX)).toEqual({ level: 3, xp: 10, gained: 0 });
  });

  it('levels up at exactly the requirement with xp 0', () => {
    expect(addXp(1, 60, 40, XP_TABLE, MAX)).toEqual({ level: 2, xp: 0, gained: 1 });
    expect(addXp(1, 0, 101, XP_TABLE, MAX)).toEqual({ level: 2, xp: 1, gained: 1 });
  });

  it('gains several levels in one grant', () => {
    // 100 + 528 + 1397 = 2025 -> level 4 with the rest.
    expect(addXp(1, 0, 2025 + 7, XP_TABLE, MAX)).toEqual({ level: 4, xp: 7, gained: 3 });
  });

  it('stops at the cap: xp 0 and the excess is dropped', () => {
    expect(addXp(19, 117_000, 1000, XP_TABLE, MAX)).toEqual({ level: 20, xp: 0, gained: 1 });
    expect(addXp(20, 0, 50_000, XP_TABLE, MAX)).toEqual({ level: 20, xp: 0, gained: 0 });
    expect(addXp(1, 0, Number.MAX_SAFE_INTEGER, XP_TABLE, MAX)).toEqual({
      level: 20,
      xp: 0,
      gained: 19,
    });
  });

  it('floors inputs, ignores negative amounts and clamps the input level', () => {
    expect(addXp(1, 10.9, 5.9, XP_TABLE, MAX)).toEqual({ level: 1, xp: 15, gained: 0 });
    expect(addXp(1, 10, -50, XP_TABLE, MAX)).toEqual({ level: 1, xp: 10, gained: 0 });
    expect(addXp(1, -10, 5, XP_TABLE, MAX)).toEqual({ level: 1, xp: 5, gained: 0 });
    expect(addXp(99, 0, 5, XP_TABLE, MAX)).toEqual({ level: 20, xp: 0, gained: 0 });
    expect(addXp(0, 0, 100, XP_TABLE, MAX)).toEqual({ level: 2, xp: 0, gained: 1 });
  });
});

/** Copy of balance.stats at M4 design time. */
const STATS: StatRules = {
  attribute_base: 10,
  hp_per_con: 0.015,
  pdef_per_con: 0.01,
  mp_per_will: 0.015,
  mdef_per_will: 0.01,
  patk_per_str: 0.02,
  matk_per_int: 0.02,
  atk_speed_per_dex: 0.01,
  min_atk_speed: 0.1,
  crit_per_dex: 0.004,
  crit_max: 0.35,
};
const STAT_RULES = { stats: STATS, combat: { crit_chance: 0.08 } };

/** Copies of content/classes/{warden,rune_mage}.yaml at M4 design time (stat fields only). */
const WARDEN: StatClass = {
  attributes: { str: 24, dex: 18, con: 22, int: 10, wis: 10, will: 14 },
  base_hp: 120,
  base_mp: 40,
  hp_per_level: 14.5,
  mp_per_level: 4,
  combat: { patk: 16, pdef: 15, matk: 6, mdef: 10, atk_speed: 1.0, attack_range: 1.8 },
  growth: { patk: 1.6, pdef: 1.4, matk: 0.5, mdef: 0.9 },
};
const RUNE_MAGE: StatClass = {
  attributes: { str: 11, dex: 16, con: 14, int: 26, wis: 20, will: 18 },
  base_hp: 80,
  base_mp: 110,
  hp_per_level: 9,
  mp_per_level: 12,
  combat: { patk: 14, pdef: 8, matk: 18, mdef: 12, atk_speed: 0.8, attack_range: 10 },
  growth: { patk: 1.1, pdef: 0.8, matk: 1.9, mdef: 1.2 },
};
const NEUTRAL: StatClass = {
  attributes: { str: 10, dex: 10, con: 10, int: 10, wis: 10, will: 10 },
  base_hp: 100,
  base_mp: 50,
  hp_per_level: 10,
  mp_per_level: 5,
  combat: { patk: 15, pdef: 10, matk: 7, mdef: 6, atk_speed: 1.25, attack_range: 2 },
  growth: { patk: 2, pdef: 1, matk: 0.5, mdef: 0.5 },
};

describe('derivePlayerStats', () => {
  it('with neutral attributes at level 1 returns the class base numbers (M3 behaviour)', () => {
    expect(derivePlayerStats(NEUTRAL, 1, STAT_RULES)).toEqual({
      maxHp: 100,
      maxMp: 50,
      patk: 15,
      pdef: 10,
      matk: 7,
      mdef: 6,
      atkSpeed: 1.25,
      attackRange: 2,
      critChance: 0.08,
    });
  });

  it('adds per-level growth with neutral attributes', () => {
    // L = 4: hp 100 + 40, mp 50 + 20, patk 15 + 8, pdef 10 + 4, matk 7 + 2, mdef 6 + 2.
    expect(derivePlayerStats(NEUTRAL, 5, STAT_RULES)).toMatchObject({
      maxHp: 140,
      maxMp: 70,
      patk: 23,
      pdef: 14,
      matk: 9,
      mdef: 8,
      atkSpeed: 1.25,
      critChance: 0.08,
    });
  });

  it('matches the warden numbers of M4.md §4.3', () => {
    expect(derivePlayerStats(WARDEN, 1, STAT_RULES)).toEqual({
      maxHp: 142,
      maxMp: 42,
      patk: 20,
      pdef: 17,
      matk: 6,
      mdef: 10,
      atkSpeed: 1.08,
      critChance: 0.112,
      attackRange: 1.8,
    });
    expect(derivePlayerStats(WARDEN, 2, STAT_RULES)).toMatchObject({
      maxHp: 159,
      maxMp: 47,
      patk: 23,
      pdef: 18,
      matk: 7,
      mdef: 11,
      atkSpeed: 1.08,
      critChance: 0.112,
    });
  });

  it('matches the rune mage numbers of M4.md §4.3', () => {
    expect(derivePlayerStats(RUNE_MAGE, 1, STAT_RULES)).toEqual({
      maxHp: 85,
      maxMp: 123,
      patk: 14,
      pdef: 8,
      matk: 24,
      mdef: 13,
      atkSpeed: 0.848,
      critChance: 0.104,
      attackRange: 10,
    });
    expect(derivePlayerStats(RUNE_MAGE, 2, STAT_RULES)).toMatchObject({
      maxHp: 94,
      maxMp: 137,
      patk: 15,
      pdef: 9,
      matk: 26,
      mdef: 14,
    });
  });

  it('grows monotonically with the level', () => {
    let previous = derivePlayerStats(WARDEN, 1, STAT_RULES);
    for (let level = 2; level <= MAX; level++) {
      const next = derivePlayerStats(WARDEN, level, STAT_RULES);
      expect(next.maxHp).toBeGreaterThan(previous.maxHp);
      expect(next.patk).toBeGreaterThanOrEqual(previous.patk);
      expect(next.pdef).toBeGreaterThanOrEqual(previous.pdef);
      expect(next.atkSpeed).toBe(previous.atkSpeed);
      previous = next;
    }
  });

  it('truncates and clamps the level to >= 1', () => {
    const one = derivePlayerStats(WARDEN, 1, STAT_RULES);
    expect(derivePlayerStats(WARDEN, 0, STAT_RULES)).toEqual(one);
    expect(derivePlayerStats(WARDEN, -4, STAT_RULES)).toEqual(one);
    expect(derivePlayerStats(WARDEN, 2.9, STAT_RULES)).toEqual(
      derivePlayerStats(WARDEN, 2, STAT_RULES),
    );
  });

  it('clamps crit to 0..crit_max and keeps atkSpeed >= 0.1 and maxHp >= 1', () => {
    const agile = { ...NEUTRAL, attributes: { ...NEUTRAL.attributes, dex: 200 } };
    expect(derivePlayerStats(agile, 1, STAT_RULES).critChance).toBe(0.35);
    const clumsy = { ...NEUTRAL, attributes: { ...NEUTRAL.attributes, dex: 0 } };
    // 0.08 - 10 * 0.004 = 0.04; atk speed 1.25 * 0.9 = 1.125.
    expect(derivePlayerStats(clumsy, 1, STAT_RULES)).toMatchObject({
      critChance: 0.04,
      atkSpeed: 1.125,
    });
    const hopeless = {
      ...NEUTRAL,
      attributes: { str: 0, dex: -200, con: -200, int: 0, wis: 0, will: -200 },
    };
    const d = derivePlayerStats(hopeless, 1, STAT_RULES);
    expect(d.critChance).toBe(0);
    expect(d.atkSpeed).toBe(0.1);
    expect(d.maxHp).toBe(1);
    expect(d.maxMp).toBe(0);
    expect(d.pdef).toBe(0);
  });
});

describe('conBand (M4.5)', () => {
  const bands = { trivial_max: -5, easy_max: -2, even_max: 1, hard_max: 3 };
  it.each([
    [10, 1, 'trivial'],
    [10, 5, 'trivial'],
    [10, 6, 'easy'],
    [10, 8, 'easy'],
    [10, 9, 'even'],
    [10, 11, 'even'],
    [10, 12, 'hard'],
    [10, 13, 'hard'],
    [10, 14, 'deadly'],
  ] as const)('player %i vs mob %i -> %s', (player, mob, band) => {
    expect(conBand(player, mob, bands)).toBe(band);
  });
  it('treats non-finite levels as even', () => {
    expect(conBand(Number.NaN, 3, bands)).toBe('even');
  });
});

describe('areaAt (M4.5)', () => {
  const areas = [
    { id: 'ford', rect: { x: 10, z: 10, width: 5, depth: 5 } },
    { id: 'meadow', rect: { x: 0, z: 0, width: 50, depth: 50 } },
  ];
  it('returns the first containing area', () => {
    expect(areaAt(areas, 12, 12)?.id).toBe('ford');
    expect(areaAt(areas, 30, 30)?.id).toBe('meadow');
  });
  it('treats east/south edges as exclusive and misses outside', () => {
    expect(areaAt(areas, 15, 12)?.id).toBe('meadow');
    expect(areaAt(areas, 50, 10)).toBeNull();
    expect(areaAt(areas, Number.NaN, 1)).toBeNull();
  });
});

describe('regenPerTick (M4.8)', () => {
  it('is pctPerS × max × tickMs / 1000 with the default factor 1', () => {
    expect(regenPerTick(1000, 0.02, 100)).toBe(2);
    expect(regenPerTick(500, 0.02, 100)).toBe(1);
    expect(regenPerTick(50, 0.1, 100)).toBe(0.5);
    expect(regenPerTick(1000, 0.02, 100, 1)).toBe(regenPerTick(1000, 0.02, 100));
  });

  it('multiplies by the factor (sitting ×3)', () => {
    expect(regenPerTick(1000, 0.02, 100, 3)).toBe(6);
    expect(regenPerTick(500, 0.02, 100, 3)).toBe(3);
    expect(regenPerTick(333, 0.02, 100, 3)).toBeCloseTo(1.998, 12);
  });

  it('scales linearly with the tick length', () => {
    expect(regenPerTick(1000, 0.02, 1000)).toBe(20);
    expect(regenPerTick(1000, 0.02, 50, 3)).toBe(3);
  });

  it.each([
    [0, 0.02, 100, 3],
    [1000, 0, 100, 3],
    [1000, 0.02, 0, 3],
    [1000, 0.02, 100, 0],
    [-1000, 0.02, 100, 1],
    [1000, -0.02, 100, 1],
    [1000, 0.02, 100, -3],
    [Number.NaN, 0.02, 100, 1],
    [1000, Number.POSITIVE_INFINITY, 100, 1],
    [1000, 0.02, 100, Number.NaN],
  ])('gives 0 for regenPerTick(%s, %s, %s, %s)', (max, pct, tickMs, factor) => {
    expect(regenPerTick(max, pct, tickMs, factor)).toBe(0);
  });
});
