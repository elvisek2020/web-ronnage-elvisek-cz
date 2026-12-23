import { describe, expect, it } from 'vitest';
import { isOlderSeq, nearbyCount, nextMoveSeq } from './intents';

describe('nearbyCount', () => {
  it('counts visible players without the own character', () => {
    expect(nearbyCount(new Set([1, 2, 3]), 2)).toBe(2);
    expect(nearbyCount(new Set([1]), 1)).toBe(0);
    // Own entity not (yet) in the state: everybody visible is somebody else.
    expect(nearbyCount(new Set([4, 5]), 1)).toBe(2);
  });

  it('assumes the own character is among the visible before `self` arrives', () => {
    expect(nearbyCount(new Set([1, 2]), null)).toBe(1);
    expect(nearbyCount(new Set(), null)).toBe(0);
  });
});

describe('nextMoveSeq', () => {
  it('increments and wraps at 2^32', () => {
    expect(nextMoveSeq(0)).toBe(1);
    expect(nextMoveSeq(41)).toBe(42);
    expect(nextMoveSeq(0xffff_ffff)).toBe(0);
  });
});

describe('isOlderSeq', () => {
  it('compares over the wrap at 2^32', () => {
    expect([isOlderSeq(5, 6), isOlderSeq(6, 6), isOlderSeq(7, 6)]).toEqual([true, false, false]);
    expect([isOlderSeq(0xffff_ffff, 0), isOlderSeq(0, 0xffff_ffff)]).toEqual([true, false]);
  });
});
