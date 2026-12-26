import { describe, expect, it } from 'vitest';
import {
  INTERP_DELAY_MS,
  InterpolationBuffer,
  MAX_EXTRAPOLATION_MS,
  type Sample,
} from './interpolation';

const at = (tMs: number, x: number, extra: Partial<Sample> = {}): Sample => ({
  tMs,
  x,
  z: 0,
  heading: 0,
  moving: true,
  ...extra,
});

describe('InterpolationBuffer', () => {
  it('has nothing to draw before the first sample', () => {
    expect(new InterpolationBuffer().sample(1000)).toBeNull();
  });

  it('draws INTERP_DELAY_MS in the past, linearly between samples', () => {
    const buffer = new InterpolationBuffer();
    buffer.push(at(0, 0));
    buffer.push(at(100, 1));
    buffer.push(at(200, 2));
    // Render time only moves forward (older samples are pruned).
    expect(buffer.sample(20 + INTERP_DELAY_MS)?.x).toBeCloseTo(0.2);
    expect(buffer.sample(100 + INTERP_DELAY_MS)?.x).toBeCloseTo(1);
    expect(buffer.sample(150 + INTERP_DELAY_MS)?.x).toBeCloseTo(1.5);
  });

  it('holds the oldest sample before the buffer covers the render time', () => {
    const buffer = new InterpolationBuffer();
    buffer.push(at(1000, 3));
    buffer.push(at(1100, 4));
    expect(buffer.sample(1000)?.x).toBe(3);
  });

  it('interpolates the heading along the shortest arc across 2π', () => {
    const buffer = new InterpolationBuffer();
    buffer.push(at(0, 0, { heading: 2 * Math.PI - 0.1 }));
    buffer.push(at(100, 0, { heading: 0.1 }));
    const heading = buffer.sample(50 + INTERP_DELAY_MS)?.heading ?? Number.NaN;
    const wrapped = ((heading % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    expect(Math.min(wrapped, 2 * Math.PI - wrapped)).toBeCloseTo(0, 6);
  });

  it('extrapolates a walking entity for at most MAX_EXTRAPOLATION_MS', () => {
    const buffer = new InterpolationBuffer();
    buffer.push(at(0, 0));
    buffer.push(at(100, 0.5));
    // Render time 50 ms past the newest sample: continue at 5 m/s.
    expect(buffer.sample(150 + INTERP_DELAY_MS)?.x).toBeCloseTo(0.75);
    // Far past it: capped.
    const capped = buffer.sample(5000)?.x;
    expect(capped).toBeCloseTo(0.5 + 0.5 * (MAX_EXTRAPOLATION_MS / 100));
  });

  it('holds a standing entity at its last position', () => {
    const buffer = new InterpolationBuffer();
    buffer.push(at(0, 0));
    buffer.push(at(100, 0.5, { moving: false }));
    expect(buffer.sample(5000)).toEqual({ x: 0.5, z: 0, heading: 0, moving: false });
  });

  it('jumps instead of sliding over large distances', () => {
    const buffer = new InterpolationBuffer();
    buffer.push(at(0, 0));
    buffer.push(at(100, 50));
    expect(buffer.size).toBe(1);
    expect(buffer.sample(110 + INTERP_DELAY_MS)?.x).toBe(50);
  });

  it('starts motion from rest after a quiet period', () => {
    const buffer = new InterpolationBuffer();
    buffer.push(at(0, 0, { moving: false }));
    buffer.push(at(5000, 0.5));
    // The old sample is re-stamped one patch interval earlier: halfway after 50 ms.
    expect(buffer.sample(4950 + INTERP_DELAY_MS)?.x).toBeCloseTo(0.25);
  });

  it('keeps the buffer bounded', () => {
    const buffer = new InterpolationBuffer();
    for (let i = 0; i < 100; i++) buffer.push(at(i * 100, i * 0.5));
    expect(buffer.size).toBeLessThanOrEqual(32);
    buffer.sample(1_000_000);
    expect(buffer.size).toBe(2);
  });
});

describe('a step through the air (R2.2)', () => {
  const stands = (tMs: number, x: number) => at(tMs, x, { moving: false });

  it('nobody slides across: also exactly 8 m, and out of a long rest', () => {
    // 200 and 249: the patch before it came early, or this one late (a shaky connection).
    for (const gapMs of [100, 200, 249, 5000]) {
      const buffer = new InterpolationBuffer();
      buffer.push(stands(0, 0));
      buffer.push(stands(gapMs, 8));
      expect(buffer.sample(gapMs + 1)?.x).toBe(8);
    }
  });

  it('whoever really runs is drawn running: a charge, the super mode, a patch that came late', () => {
    for (const [gapMs, metres] of [
      [100, 1.8],
      [100, 2.7],
      [5, 2.7],
      [200, 5.4],
    ] as const) {
      const buffer = new InterpolationBuffer();
      buffer.push(at(0, 0));
      buffer.push(at(gapMs, metres));
      expect(buffer.sample(INTERP_DELAY_MS)?.x).toBe(0);
    }
  });
});
