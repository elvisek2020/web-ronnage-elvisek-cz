import { describe, expect, it } from 'vitest';
import { acesFilmic, inverseToneMap, neutral, toneMap, type Rgb } from './tone';

describe('tone mapping twins (M6.2)', () => {
  it('maps black to black and saturates bright input', () => {
    expect(acesFilmic([0, 0, 0], 1)[0]).toBeCloseTo(0, 2);
    expect(acesFilmic([100, 100, 100], 1)[1]).toBeGreaterThan(0.95);
    expect(neutral([0.3, 0.3, 0.3], 1)[0]).toBeCloseTo(0.3 - 0.04, 5);
  });

  // Neutral desaturates compressed highlights (channels couple): 2 % there, 1 % elsewhere.
  it.each([
    ['aces', 0.011],
    ['neutral', 0.02],
    ['none', 0.01],
  ] as const)('inverts %s', (name, tolerance) => {
    const targets: Rgb[] = [
      [0.8, 0.85, 0.9],
      [0.2, 0.3, 0.55],
      [0.9, 0.6, 0.35],
      [0.02, 0.03, 0.06],
    ];
    for (const exposure of [0.8, 1, 1.6]) {
      for (const target of targets) {
        const scene = inverseToneMap(name, target, exposure);
        const back = toneMap(name, scene, exposure);
        for (let i = 0; i < 3; i++) expect(Math.abs(back[i]! - target[i]!)).toBeLessThan(tolerance);
      }
    }
  });

  it('stays put for the pale blue horizon of the coast at any exposure (M6.3)', () => {
    // The target of the violet sea: tiny exposure steps must never throw the result away.
    for (let e = 0.9; e < 1.1; e += 0.0005) {
      for (const target of [
        [0.52, 0.71, 0.93],
        [0.35, 0.6, 1],
        [0.2, 0.45, 0.93],
      ] as Rgb[]) {
        const scene = inverseToneMap('aces', target, e);
        expect(Math.max(...scene)).toBeLessThan(4);
        const back = acesFilmic(scene, e);
        expect(Math.abs(back[1] - target[1])).toBeLessThan(0.05);
      }
    }
  });

  it('clamps unreachable targets instead of exploding', () => {
    const scene = inverseToneMap('aces', [1, 1, 1], 1);
    for (const v of scene) {
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeLessThan(50);
    }
  });
});
