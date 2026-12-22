import { describe, expect, it } from 'vitest';
import { dayPhaseOf, timeOfDayAt, weatherAt } from './world-time';

describe('world time (M6.2)', () => {
  it('cycles every day_length_s and honours the offset', () => {
    expect(timeOfDayAt(0, 2880, 0)).toBe(0);
    expect(timeOfDayAt(1440_000, 2880, 0)).toBeCloseTo(0.5);
    expect(timeOfDayAt(2880_000, 2880, 0)).toBe(0);
    expect(timeOfDayAt(0, 2880, 720)).toBeCloseTo(0.25);
  });

  it('names the phases', () => {
    expect(dayPhaseOf(0)).toBe('night');
    expect(dayPhaseOf(0.25)).toBe('dawn');
    expect(dayPhaseOf(0.5)).toBe('day');
    expect(dayPhaseOf(0.7)).toBe('golden');
    expect(dayPhaseOf(0.77)).toBe('dusk');
  });

  it('is deterministic and caps rain at max_rain_share', () => {
    const rules = { seed: 7, slot_s: 900, max_rain_share: 0.2 };
    const weights = { clear: 1, rain: 10 };
    let rain = 0;
    const slots = 4000;
    for (let i = 0; i < slots; i++) {
      const at = i * 900_000;
      expect(weatherAt(at, rules, 3, weights)).toBe(weatherAt(at + 1000, rules, 3, weights));
      if (weatherAt(at, rules, 3, weights) === 'rain') rain++;
    }
    expect(rain / slots).toBeLessThan(0.23);
    expect(weatherAt(0, rules, 0, {})).toBe('clear');
  });
});
