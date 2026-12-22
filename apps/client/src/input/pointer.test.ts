import { describe, expect, it } from 'vitest';
import {
  MAX_MOVES_PER_SECOND,
  Throttle,
  groundPointFromRay,
  isTypingTarget,
  pointerNdc,
} from './pointer';

describe('groundPointFromRay', () => {
  it('intersects a downward ray with the plane y = 0', () => {
    const hit = groundPointFromRay({ x: 10, y: 20, z: 30 }, { x: 0.5, y: -1, z: -0.25 });
    expect(hit?.x).toBeCloseTo(20);
    expect(hit?.z).toBeCloseTo(25);
  });

  it('misses for rays that do not point down at the ground', () => {
    expect(groundPointFromRay({ x: 0, y: 10, z: 0 }, { x: 1, y: 0, z: 0 })).toBeNull();
    expect(groundPointFromRay({ x: 0, y: 10, z: 0 }, { x: 0, y: 1, z: 0 })).toBeNull();
    expect(groundPointFromRay({ x: 0, y: -1, z: 0 }, { x: 0, y: -1, z: 0 })).toBeNull();
    expect(groundPointFromRay({ x: 0, y: 10, z: 0 }, { x: Number.NaN, y: -1, z: 0 })).toBeNull();
  });
});

describe('groundPointFromRay on terrain (M6.2 §10.3)', () => {
  const flat = () => 0;
  // A slope rising 0.5 m per metre towards +x, starting at x = 10.
  const slope = (x: number) => Math.max(0, (x - 10) * 0.5);

  it('a flat terrain gives the plane hit (old behaviour in the valley)', () => {
    const hit = groundPointFromRay({ x: 10, y: 20, z: 30 }, { x: 0.5, y: -1, z: -0.25 }, flat);
    expect(hit?.x).toBeCloseTo(20, 2);
    expect(hit?.z).toBeCloseTo(25, 2);
  });

  it('hits a slope facing the camera before the plane would', () => {
    // From high above x = 0 looking down towards +x at 45°: the plane hit would be at x = 30.
    const origin = { x: 0, y: 30, z: 0 };
    const direction = { x: 1, y: -1, z: 0 };
    const hit = groundPointFromRay(origin, direction, slope);
    // Ray y = 30 - x meets y = 0.5 (x - 10) at x = 70 / 3.
    expect(hit?.x).toBeCloseTo(70 / 3, 2);
    expect(hit?.z).toBeCloseTo(0, 5);
    const plane = groundPointFromRay(origin, direction);
    expect(plane?.x).toBeCloseTo(30);
  });

  it('a ray grazing over a ridge hits the far side of a valley', () => {
    const ridge = (x: number) => (x > 20 && x < 22 ? 8 : 0);
    const hit = groundPointFromRay({ x: 0, y: 10, z: 0 }, { x: 1, y: -0.2, z: 0 }, ridge);
    // The ray is at y = 6 at x = 20, below the 8 m ridge: it stops at the ridge face.
    expect(hit?.x).toBeGreaterThanOrEqual(19.9);
    expect(hit?.x).toBeLessThanOrEqual(21);
  });

  it('a ray looking up at a mountain hits it; one over everything falls back to the plane', () => {
    const wall = (x: number) => (x > 50 ? 200 : 0);
    const hit = groundPointFromRay({ x: 0, y: 10, z: 0 }, { x: 1, y: 0.1, z: 0 }, wall);
    expect(hit?.x).toBeCloseTo(50, 0);
    expect(groundPointFromRay({ x: 0, y: 10, z: 0 }, { x: 0, y: 1, z: 0 }, wall)).toBeNull();
  });

  it('a camera below the terrain falls back to the plane', () => {
    const hill = () => 50;
    const hit = groundPointFromRay({ x: 0, y: 10, z: 0 }, { x: 0, y: -1, z: 0 }, hill);
    expect(hit).toEqual({ x: 0, z: 0 });
  });
});

describe('pointerNdc', () => {
  const rect = { left: 100, top: 50, width: 800, height: 600 };

  it('maps client coordinates to -1..1 with y up', () => {
    expect(pointerNdc(500, 350, rect)).toEqual({ x: 0, y: 0 });
    expect(pointerNdc(100, 50, rect)).toEqual({ x: -1, y: 1 });
    expect(pointerNdc(900, 650, rect)).toEqual({ x: 1, y: -1 });
  });

  it('refuses an empty rectangle', () => {
    expect(pointerNdc(0, 0, { left: 0, top: 0, width: 0, height: 10 })).toBeNull();
  });
});

describe('Throttle', () => {
  it('allows at most 8 sends per second and sends the latest pending value', () => {
    expect(MAX_MOVES_PER_SECOND).toBe(8);
    const throttle = new Throttle<string>();
    expect(throttle.offer('a', 1000)).toBe('a');
    expect(throttle.offer('b', 1050)).toBeNull();
    expect(throttle.offer('c', 1060)).toBeNull();
    expect(throttle.nextDueInMs(1060)).toBeCloseTo(65);
    expect(throttle.due(1100)).toBeNull();
    expect(throttle.due(1125)).toBe('c');
    expect(throttle.due(1300)).toBeNull();
    expect(throttle.nextDueInMs(1300)).toBeNull();
    expect(throttle.offer('d', 1300)).toBe('d');
  });

  it('never exceeds the rate under a click storm', () => {
    const throttle = new Throttle<number>();
    let sent = 0;
    for (let t = 0; t < 1000; t += 5) {
      if (throttle.offer(t, t) !== null) sent++;
      if (throttle.due(t) !== null) sent++;
    }
    expect(sent).toBeLessThanOrEqual(8);
  });

  it('drops the pending value on clear', () => {
    const throttle = new Throttle<string>();
    throttle.offer('a', 0);
    throttle.offer('b', 10);
    throttle.clear();
    expect(throttle.due(1000)).toBeNull();
  });
});

describe('keys', () => {
  it('treats non-elements as no typing target', () => {
    expect(isTypingTarget(null)).toBe(false);
  });
});
