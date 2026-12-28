import { describe, expect, it } from 'vitest';
import { seamLight } from '../figures/skin-state';
import { dropPose, halberdPose } from './motion';

describe('a chandelier (HN)', () => {
  const again = 19_400;
  it('falls ever faster, lies there, and is pulled up until its rope can be held', () => {
    const drop = { downAtMs: 1_600, readyAtMs: 21_000 };
    const half = dropPose(drop, again, 1_300);
    expect(half.falls).toBeCloseTo(0.5);
    expect(half.up).toBeCloseTo(0.75);
    expect(dropPose(drop, again, 1_600)).toMatchObject({ up: 0, falls: 0, ready: 0 });
    // The server says no more when it was down: the same way on.
    const lies = { downAtMs: null, readyAtMs: 21_000 };
    expect(dropPose(lies, again, 2_500).up).toBe(0);
    const later = [6_000, 12_000, 18_000].map((ms) => dropPose(lies, again, ms).up);
    expect(later).toEqual([...later].sort((a, b) => a - b));
    expect(later[0]).toBeGreaterThan(0);
    expect(dropPose(lies, again, 21_000)).toEqual({ up: 1, falls: 0, ready: 1 });
  });
  it('hangs there for whoever comes back into the middle of its way', () => {
    // A new page knows only the time that is left.
    const pose = dropPose({ downAtMs: null, readyAtMs: 5_000 }, 5_000, 0);
    expect(pose).toMatchObject({ up: 0, ready: 0 });
  });
});

describe('the halberds of „Zbraň ven!“', () => {
  it('stand up, lean back, and lie flat in the moment of the blow', () => {
    expect(halberdPose(0, null)).toMatchObject({ up: 0 });
    expect(halberdPose(0.5, null)!.up).toBe(1);
    expect(halberdPose(2, null)!.lean).toBeLessThan(0);
    expect(halberdPose(2.4, 0.1)!.lean).toBeGreaterThan(1.5);
    expect(halberdPose(2.4, 0.9)!.up).toBeLessThan(0.8);
    expect(halberdPose(2.4, 1.2)).toBeNull();
  });
});

describe('the light in the seams of a skin that is open (HN, PV1)', () => {
  it('comes at once, flickers before its end and goes out', () => {
    let light = 0;
    for (let ms = 0; ms < 300; ms += 50) light = seamLight(light, { openUntilMs: 9_000 }, ms, 0.05);
    expect(light).toBe(1);
    const last = seamLight(1, { openUntilMs: 9_000 }, 9_000 - 95 * Math.PI, 0.05);
    expect(last).toBeLessThan(1);
    // Not for whoever wants less motion.
    expect(seamLight(1, { openUntilMs: 9_000 }, 9_000 - 95 * Math.PI, 0.05, true)).toBe(1);
    expect(seamLight(1, { openUntilMs: 9_000 }, 9_100, 1)).toBe(0);
  });
});
