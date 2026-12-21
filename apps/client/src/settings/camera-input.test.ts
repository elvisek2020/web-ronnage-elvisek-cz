import { describe, expect, it } from 'vitest';
import { scaleDragPixels, scaleTiltPixels, scaleYawDirection } from './camera-input';

describe('scaleDragPixels', () => {
  it('multiplies by the sensitivity', () => {
    expect(scaleDragPixels(10, { sensitivity: 1, invert: false })).toBe(10);
    expect(scaleDragPixels(10, { sensitivity: 0.5, invert: false })).toBe(5);
    expect(scaleDragPixels(-8, { sensitivity: 2.5, invert: false })).toBe(-20);
  });

  it('reverses the direction when inverted', () => {
    expect(scaleDragPixels(10, { sensitivity: 1.5, invert: true })).toBe(-15);
    expect(scaleDragPixels(-4, { sensitivity: 1, invert: true })).toBe(4);
  });

  it('never returns -0', () => {
    expect(Object.is(scaleDragPixels(0, { sensitivity: 2, invert: true }), 0)).toBe(true);
  });
});

describe('scaleYawDirection', () => {
  it('only inverts (the rig keeps its own speed)', () => {
    expect(scaleYawDirection(1, { sensitivity: 3, invert: false })).toBe(1);
    expect(scaleYawDirection(-1, { sensitivity: 0.25, invert: false })).toBe(-1);
    expect(scaleYawDirection(1, { sensitivity: 3, invert: true })).toBe(-1);
    expect(scaleYawDirection(-1, { sensitivity: 1, invert: true })).toBe(1);
    expect(Object.is(scaleYawDirection(0, { sensitivity: 1, invert: true }), 0)).toBe(true);
  });
});

describe('scaleTiltPixels', () => {
  it('applies the sensitivity but not the turn inversion', () => {
    expect(scaleTiltPixels(10, { sensitivity: 1, invert: false })).toBe(10);
    expect(scaleTiltPixels(10, { sensitivity: 0.5, invert: true })).toBe(5);
    expect(Object.is(scaleTiltPixels(0, { sensitivity: 2, invert: true }), 0)).toBe(true);
  });
});
