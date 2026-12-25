import { expect, it } from 'vitest';
import { cycleM, cyclePart, runShare } from './stride';

it('mixes in as much of the run as the speed asks for, never a trot', () => {
  expect(runShare(0)).toBe(0);
  expect(runShare(1.1)).toBe(0);
  expect(runShare(1.5)).toBeCloseTo(0.1);
  expect(runShare(9)).toBe(0.2);
  expect(runShare(-1)).toBe(0);
});

it('about two steps a second at every speed people walk at', () => {
  for (const speed of [1.4, 1.5, 1.6, 1.7, 1.8]) {
    const steps = (2 * speed) / cycleM(runShare(speed));
    expect(steps).toBeGreaterThan(1.85);
    expect(steps).toBeLessThan(2.15);
  }
});

it('a longer cycle with more of the run; parts of a cycle also backwards', () => {
  expect(cycleM(0)).toBe(1.29);
  expect(cycleM(0.2)).toBe(1.95);
  expect(cycleM(0.125)).toBeCloseTo((1.52 + 1.7) / 2);
  expect(cyclePart(2.25)).toBeCloseTo(0.25);
  expect(cyclePart(-0.25)).toBeCloseTo(0.75);
});
