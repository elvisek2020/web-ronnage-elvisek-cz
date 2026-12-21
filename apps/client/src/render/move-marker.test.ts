import { describe, expect, it } from 'vitest';
import { pulseAt } from './move-marker';
import { BOB_HEIGHT_M, BOB_STEP_M, bobOffset, bobPhaseStep } from './walk-bob';

describe('pulseAt', () => {
  it('grows and fades over one cycle', () => {
    const start = pulseAt(0);
    const end = pulseAt(0.99);
    expect(end.scale).toBeGreaterThan(start.scale);
    expect(end.opacity).toBeLessThan(start.opacity);
    expect(pulseAt(1.25)).toEqual(pulseAt(0.25));
  });
});

describe('walk bob', () => {
  it('bounces once per step and stays still when standing', () => {
    expect(bobPhaseStep(BOB_STEP_M)).toBeCloseTo(Math.PI);
    expect(bobOffset(Math.PI / 2, 1)).toBeCloseTo(BOB_HEIGHT_M);
    expect(bobOffset(0, 1)).toBe(0);
    expect(bobOffset(Math.PI / 2, 0)).toBe(0);
    expect(bobOffset(-Math.PI / 2, 1)).toBeCloseTo(BOB_HEIGHT_M);
  });
});
