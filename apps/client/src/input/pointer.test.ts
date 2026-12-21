import { describe, expect, it } from 'vitest';
import {
  MAX_MOVES_PER_SECOND,
  Throttle,
  groundPointFromRay,
  isTypingTarget,
  pitchDirection,
  pointerNdc,
  yawDirection,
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
  it('maps held Q/E to a rotation direction', () => {
    expect(yawDirection(new Set(['KeyQ']))).toBe(1);
    expect(yawDirection(new Set(['KeyE']))).toBe(-1);
    expect(yawDirection(new Set(['KeyQ', 'KeyE']))).toBe(0);
    expect(yawDirection(new Set())).toBe(0);
  });

  it('maps held ↑/↓ to a tilt direction (↑ towards the horizon)', () => {
    expect(pitchDirection(new Set(['ArrowUp']))).toBe(-1);
    expect(pitchDirection(new Set(['ArrowDown']))).toBe(1);
    expect(pitchDirection(new Set(['ArrowUp', 'ArrowDown']))).toBe(0);
    expect(pitchDirection(new Set(['KeyQ']))).toBe(0);
  });

  it('treats non-elements as no typing target', () => {
    expect(isTypingTarget(null)).toBe(false);
  });
});
