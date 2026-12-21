import { describe, expect, it } from 'vitest';
import { distance, formatPoint, pathEnd, pathLength, walkTimeoutMs } from './movement';

describe('m2 movement helpers', () => {
  it('measures distances and paths', () => {
    expect(distance({ x: 0, z: 0 }, { x: 3, z: 4 })).toBe(5);
    expect(pathLength([0, 0, 3, 4, 3, 10])).toBe(11);
    expect(pathEnd([0, 0, 3, 4, 36.25, 116.25])).toEqual({ x: 36.25, z: 116.25 });
  });

  it('rejects malformed paths', () => {
    expect(() => pathEnd([1, 2])).toThrow(RangeError);
    expect(() => pathEnd([1, 2, 3])).toThrow(RangeError);
  });

  it('derives the walking timeout from length and speed', () => {
    expect(walkTimeoutMs({ seq: 1, tick: 1, speed: 5, points: [0, 0, 10, 0] }, 3000)).toBe(5000);
    expect(walkTimeoutMs({ seq: 1, tick: 1, speed: 0, points: [0, 0, 10, 0] }, 3000)).toBe(3000);
  });

  it('formats points', () => {
    expect(formatPoint({ x: 104, z: 136.004 })).toBe('(104.00, 136.00)');
  });
});
