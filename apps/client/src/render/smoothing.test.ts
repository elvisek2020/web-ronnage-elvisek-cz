import { describe, expect, it } from 'vitest';
import { angleDelta, lerpAngle, smoothingFactor } from './smoothing';

describe('smoothingFactor', () => {
  it('is 0 without elapsed time and grows towards 1', () => {
    expect(smoothingFactor(0)).toBe(0);
    expect(smoothingFactor(-1)).toBe(0);
    expect(smoothingFactor(Number.NaN)).toBe(0);
    expect(smoothingFactor(0.016, 10)).toBeCloseTo(1 - Math.exp(-0.16));
    expect(smoothingFactor(10, 10)).toBeCloseTo(1);
  });

  it('is frame-rate independent', () => {
    const remainingAfter = (steps: number, dt: number) => {
      let remaining = 1;
      for (let i = 0; i < steps; i++) remaining *= 1 - smoothingFactor(dt, 8);
      return remaining;
    };
    expect(remainingAfter(60, 1 / 60)).toBeCloseTo(remainingAfter(30, 1 / 30), 10);
  });
});

describe('angleDelta / lerpAngle', () => {
  it('takes the shorter arc across ±PI', () => {
    expect(angleDelta(0, Math.PI / 2)).toBeCloseTo(Math.PI / 2);
    expect(angleDelta(Math.PI - 0.1, -Math.PI + 0.1)).toBeCloseTo(0.2);
    expect(angleDelta(0, 4 * Math.PI + 0.5)).toBeCloseTo(0.5);
    expect(angleDelta(0, Math.PI)).toBeCloseTo(Math.PI);
  });

  it('interpolates along the shorter arc', () => {
    expect(lerpAngle(Math.PI - 0.1, -Math.PI + 0.1, 0.5)).toBeCloseTo(Math.PI);
    expect(lerpAngle(1, 2, 0)).toBe(1);
    expect(lerpAngle(1, 2, 1)).toBeCloseTo(2);
  });
});
