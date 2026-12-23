import { describe, expect, it } from 'vitest';
import { DecidingSeq, isOlderSeq, nearbyCount, nextMoveSeq } from './intents';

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

describe('DecidingSeq (M4.16)', () => {
  it('a skill in reach leaves the walk before it in charge', () => {
    const deciding = new DecidingSeq();
    // move_to 5, then three skills.
    let latest = 5;
    for (let i = 0; i < 3; i += 1) latest = deciding.skill(latest);
    expect(latest).toBe(8);
    expect(deciding.decides(5, latest)).toBe(true);
    expect(deciding.decides(8, latest)).toBe(false);
    expect(deciding.decides(4, latest)).toBe(false);
  });

  it('once the skill walks only its own path counts, after a new click only that one', () => {
    const deciding = new DecidingSeq();
    const seq = deciding.skill(5);
    deciding.walks(seq);
    expect(deciding.decides(5, seq)).toBe(false);
    expect(deciding.decides(seq, seq)).toBe(true);
    deciding.skill(seq);
    // The player clicks (seq + 2) before the server says anything.
    expect(deciding.decides(seq, seq + 2)).toBe(false);
    expect(deciding.decides(seq + 2, seq + 2)).toBe(true);
  });
});
