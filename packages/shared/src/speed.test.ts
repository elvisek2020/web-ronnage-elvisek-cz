import { describe, expect, it } from 'vitest';
import { composeSpeedFactor, composeSpeedMps, SPEED_FACTOR_LIMITS } from './speed';

describe('speed composition (M4.15)', () => {
  it('multiplies the sources in the sim order, starting from 1', () => {
    const bySource: Record<string, number> = { locomotion: 1.8, effects: 0.7, gm: 3 };
    const sim = Object.keys(bySource)
      .sort()
      .reduce((acc, id) => acc * (bySource[id] ?? 1), 1);
    expect(composeSpeedFactor({ effects: 0.7, gm: 3, locomotion: 1.8 })).toBe(sim);
    expect(composeSpeedMps(5, { effects: 0.7, gm: 3, locomotion: 1.8 })).toBe(5 * sim);
  });

  it('gives the pre-M4.15 double without super mode', () => {
    expect(composeSpeedMps(5, { effects: 1.15, locomotion: 1.8 })).toBe(5 * (1.15 * 1.8));
    expect(composeSpeedMps(5, {})).toBe(5);
  });

  it('clamps the product and ignores malformed factors', () => {
    expect(composeSpeedFactor({ effects: 1.5, gm: 3, locomotion: 1.8 })).toBe(
      SPEED_FACTOR_LIMITS.max,
    );
    expect(composeSpeedFactor({ effects: Number.NaN, gm: -1, locomotion: 0 })).toBe(1);
  });
});
