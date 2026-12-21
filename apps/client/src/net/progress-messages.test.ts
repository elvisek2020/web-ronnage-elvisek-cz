import { describe, expect, it } from 'vitest';
import { toLevelUp, toProgress, toStats, toXpGain } from './progress-messages';

const STATS = {
  level: 2,
  attributes: { str: 12, dex: 11, con: 13, int: 8, wis: 9, will: 10 },
  maxHp: 159,
  maxMp: 47,
  patk: 23,
  pdef: 18,
  matk: 7,
  mdef: 11,
  atkSpeed: 1.08,
  critChance: 0.112,
  attackRange: 1.8,
};

describe('toProgress', () => {
  it('accepts a valid message and drops extra fields', () => {
    expect(toProgress({ level: 1, xp: 40, xpToNext: 100, sp: 3, extra: 1 })).toEqual({
      level: 1,
      xp: 40,
      xpToNext: 100,
      sp: 3,
    });
    expect(toProgress({ level: 20, xp: 0, xpToNext: 0, sp: 0 })).toEqual({
      level: 20,
      xp: 0,
      xpToNext: 0,
      sp: 0,
    });
  });

  it('rejects malformed messages', () => {
    expect(toProgress(null)).toBeNull();
    expect(toProgress('x')).toBeNull();
    expect(toProgress({ level: 0, xp: 0, xpToNext: 100, sp: 0 })).toBeNull();
    expect(toProgress({ level: 1.5, xp: 0, xpToNext: 100, sp: 0 })).toBeNull();
    expect(toProgress({ level: 1, xp: -1, xpToNext: 100, sp: 0 })).toBeNull();
    expect(toProgress({ level: 1, xp: 0, xpToNext: Number.NaN, sp: 0 })).toBeNull();
    expect(toProgress({ level: 1, xp: 0, xpToNext: 100 })).toBeNull();
  });
});

describe('toStats', () => {
  it('accepts a valid sheet', () => {
    expect(toStats(STATS)).toEqual(STATS);
  });

  it('clamps the crit chance to 1', () => {
    expect(toStats({ ...STATS, critChance: 3 })?.critChance).toBe(1);
  });

  it('rejects missing or invalid numbers and attributes', () => {
    expect(toStats(undefined)).toBeNull();
    expect(toStats({ ...STATS, level: 0 })).toBeNull();
    expect(toStats({ ...STATS, maxHp: 'a lot' })).toBeNull();
    expect(toStats({ ...STATS, atkSpeed: Number.POSITIVE_INFINITY })).toBeNull();
    expect(toStats({ ...STATS, attributes: null })).toBeNull();
    expect(toStats({ ...STATS, attributes: { ...STATS.attributes, will: -2 } })).toBeNull();
    const { attackRange: _omit, ...withoutRange } = STATS;
    expect(toStats(withoutRange)).toBeNull();
  });
});

describe('toXpGain', () => {
  it('accepts xp/sp and normalises the source', () => {
    expect(toXpGain({ xp: 40, sp: 3, source: 7 })).toEqual({ xp: 40, sp: 3, source: 7 });
    expect(toXpGain({ xp: 40, sp: 0, source: null })).toEqual({ xp: 40, sp: 0, source: null });
    expect(toXpGain({ xp: 40, sp: 0, source: -1 })).toEqual({ xp: 40, sp: 0, source: null });
    expect(toXpGain({ xp: 40, sp: 0 })).toEqual({ xp: 40, sp: 0, source: null });
  });

  it('rejects invalid amounts', () => {
    expect(toXpGain({ xp: -1, sp: 0, source: 1 })).toBeNull();
    expect(toXpGain({ xp: 1, source: 1 })).toBeNull();
    expect(toXpGain([])).toBeNull();
  });
});

describe('toLevelUp', () => {
  it('accepts a positive integer level only', () => {
    expect(toLevelUp({ level: 3 })).toEqual({ level: 3 });
    expect(toLevelUp({ level: 0 })).toBeNull();
    expect(toLevelUp({ level: '3' })).toBeNull();
    expect(toLevelUp(null)).toBeNull();
  });
});
