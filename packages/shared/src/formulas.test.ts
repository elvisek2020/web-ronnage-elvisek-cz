import type { XpCurve } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { buildXpTable, levelForTotalXp, totalXpForLevel, xpToNext } from './formulas';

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
