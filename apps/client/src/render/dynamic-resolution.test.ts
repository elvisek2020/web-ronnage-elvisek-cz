import { describe, expect, it } from 'vitest';
import { DYNAMIC_RESOLUTION_MIN_SCALE, DynamicResolution } from './dynamic-resolution';

const run = (controller: DynamicResolution, fps: number, seconds: number): number | null => {
  let last: number | null = null;
  for (let i = 0; i < Math.round(fps * seconds); i++) {
    const next = controller.push(1 / fps);
    if (next !== null) last = next;
  }
  return last;
};

describe('DynamicResolution (M6.2 round 1)', () => {
  it('lowers the scale while the frame rate is below the target, never under the floor', () => {
    const controller = new DynamicResolution(55);
    expect(run(controller, 30, 1.05)).toBeCloseTo(0.92);
    run(controller, 30, 10);
    expect(controller.scale).toBe(DYNAMIC_RESOLUTION_MIN_SCALE);
  });

  it('rises again in smaller steps once there is headroom', () => {
    const controller = new DynamicResolution(55);
    run(controller, 30, 2.5);
    const low = controller.scale;
    expect(low).toBeCloseTo(0.84);
    // The first window still holds the slow tail; afterwards +0.04 per window.
    run(controller, 60, 3.6);
    expect(controller.scale).toBeGreaterThan(low);
    expect(controller.scale).toBeLessThanOrEqual(low + 0.08 + 1e-9);
    run(controller, 60, 20);
    expect(controller.scale).toBe(1);
  });

  it('holds inside the dead band and skips windows with a stall', () => {
    const controller = new DynamicResolution(55);
    expect(run(controller, 54, 3)).toBeNull();
    controller.push(0.5);
    expect(run(controller, 30, 0.6)).toBeNull();
    expect(controller.scale).toBe(1);
    controller.reset();
    expect(controller.scale).toBe(1);
  });
});
