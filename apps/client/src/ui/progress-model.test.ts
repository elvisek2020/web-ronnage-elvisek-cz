import { describe, expect, it } from 'vitest';
import { levelIncreased, xpBarModel } from './progress-model';

describe('xpBarModel', () => {
  it('fills by xp / xpToNext with a floored percent label', () => {
    expect(xpBarModel({ level: 1, xp: 25, xpToNext: 100, sp: 0 })).toEqual({
      fillPct: 25,
      labelKey: 'ui.progress.xp_bar',
      labelParams: { xp: 25, max: 100, pct: 0.25 },
      atCap: false,
    });
    const almost = xpBarModel({ level: 1, xp: 999, xpToNext: 1000, sp: 0 });
    expect(almost.labelParams?.pct).toBe(0.99);
    expect(almost.fillPct).toBeCloseTo(99.9);
  });

  it('clamps overfull progress', () => {
    expect(xpBarModel({ level: 1, xp: 250, xpToNext: 100, sp: 0 }).fillPct).toBe(100);
  });

  it('shows a full bar and the cap text at the level cap', () => {
    expect(xpBarModel({ level: 20, xp: 0, xpToNext: 0, sp: 9 })).toEqual({
      fillPct: 100,
      labelKey: 'ui.progress.xp_max_level',
      atCap: true,
    });
  });
});

describe('levelIncreased', () => {
  it('detects only an increase of a known level', () => {
    expect(levelIncreased(1, 2)).toBe(true);
    expect(levelIncreased(1, 5)).toBe(true);
    expect(levelIncreased(2, 2)).toBe(false);
    expect(levelIncreased(3, 2)).toBe(false);
    expect(levelIncreased(undefined, 4)).toBe(false);
    expect(levelIncreased(0, 4)).toBe(false);
  });
});
