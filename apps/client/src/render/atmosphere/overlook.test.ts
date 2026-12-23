import { describe, expect, it } from 'vitest';
import { OVERLOOK_HAZE, overlookHaze } from './overlook';

describe('haze from above the coast (M6.3)', () => {
  it('thins high over the coast only, more on presets with a short fog range', () => {
    expect(overlookHaze(20, 1300, 420, 700)).toBe(1);
    expect(overlookHaze(300, 500, 420, 700)).toBe(1);
    expect(overlookHaze(160, 1500, 420, 700)).toBeCloseTo(OVERLOOK_HAZE.short);
    expect(overlookHaze(160, 1500, 700, 700)).toBeCloseTo(OVERLOOK_HAZE.full);
  });
});
