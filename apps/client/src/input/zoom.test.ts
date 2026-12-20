import { describe, expect, it } from 'vitest';
import { wheelSteps } from './zoom';

describe('wheelSteps', () => {
  it('normalises pixel, line and page deltas', () => {
    expect(wheelSteps(100, 0, 800)).toBe(1);
    expect(wheelSteps(-3, 1, 800)).toBeCloseTo(-0.48);
    expect(wheelSteps(1, 2, 800)).toBe(3);
  });

  it('caps a single event at three steps', () => {
    expect(wheelSteps(5000, 0, 800)).toBe(3);
    expect(wheelSteps(-5000, 0, 800)).toBe(-3);
  });
});
