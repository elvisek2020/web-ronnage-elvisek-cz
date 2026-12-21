import type { StatsMessage } from '@ronnage/protocol';
import type { StatSheet } from '@ronnage/sim';
import { describe, expect, it } from 'vitest';
import {
  levelUpMessageOf,
  progressMessageOf,
  sameProgress,
  sameStats,
  statsMessageOf,
  xpGainMessageOf,
} from '../src/rooms/progress-messages';

const SHEET: StatSheet = {
  attributes: { str: 12, dex: 11, con: 13, int: 8, wis: 9, will: 10 },
  stats: {
    maxHp: 142,
    maxMp: 42,
    patk: 20,
    pdef: 17,
    matk: 6,
    mdef: 10,
    atkSpeed: 1.08,
    attackRange: 1.8,
    critChance: 0.112,
  },
};

describe('progress messages', () => {
  it('builds `progress` from a progressOf snapshot (copy, no extra fields)', () => {
    const snapshot = { level: 3, xp: 120, xpToNext: 1397, sp: 9 };
    const message = progressMessageOf(snapshot);
    expect(message).toEqual({ level: 3, xp: 120, xpToNext: 1397, sp: 9 });
    expect(message).not.toBe(snapshot);
  });

  it('builds `stats` from the stat sheet and the level', () => {
    const message = statsMessageOf(2, SHEET);
    expect(message).toEqual({
      level: 2,
      attributes: { str: 12, dex: 11, con: 13, int: 8, wis: 9, will: 10 },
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
    // The message owns its attributes: later sim changes never leak into the last sent copy.
    expect(message.attributes).not.toBe(SHEET.attributes);
  });

  it('maps the progression events to `xp_gain` and `level_up`', () => {
    expect(
      xpGainMessageOf({ entity: 4, xp: 40, sp: 3, source: 17, level: 2, totalXpInLevel: 12 }),
    ).toEqual({ xp: 40, sp: 3, source: 17 });
    expect(
      xpGainMessageOf({ entity: 4, xp: 5, sp: 0, source: null, level: 1, totalXpInLevel: 5 }),
    ).toEqual({ xp: 5, sp: 0, source: null });
    expect(levelUpMessageOf({ entity: 4, level: 4, previousLevel: 1 })).toEqual({ level: 4 });
  });

  it('detects changed progress (null = never sent)', () => {
    const a = { level: 1, xp: 10, xpToNext: 100, sp: 1 };
    expect(sameProgress(null, a)).toBe(false);
    expect(sameProgress(a, { ...a })).toBe(true);
    for (const change of [{ level: 2 }, { xp: 11 }, { xpToNext: 0 }, { sp: 2 }]) {
      expect(sameProgress(a, { ...a, ...change }), JSON.stringify(change)).toBe(false);
    }
  });

  it('detects changed stats, attributes included (null = never sent)', () => {
    const a: StatsMessage = statsMessageOf(1, SHEET);
    expect(sameStats(null, a)).toBe(false);
    expect(sameStats(a, statsMessageOf(1, SHEET))).toBe(true);
    expect(sameStats(a, { ...a, level: 2 })).toBe(false);
    expect(sameStats(a, { ...a, maxHp: 143 })).toBe(false);
    expect(sameStats(a, { ...a, critChance: 0.2 })).toBe(false);
    expect(sameStats(a, { ...a, attackRange: 2 })).toBe(false);
    expect(sameStats(a, { ...a, attributes: { ...a.attributes, will: 11 } })).toBe(false);
  });
});
