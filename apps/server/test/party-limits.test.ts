/** D1 (docs/milestones/D1.md §4.6): how often an account may invite, and who is brought together again after a restart. */
import { describe, expect, it } from 'vitest';
import { InviteLimits } from '../src/features/party/invite-limits';
import { Wishes } from '../src/features/party/wishes';

const RULES = {
  answer_s: 60,
  per_window: 5,
  guest_per_window: 3,
  window_s: 600,
  refusals: 2,
  unanswered: 2,
  silence_s: 600,
};
const S = 1000;

describe('InviteLimits', () => {
  const sentTimes = (count: number) => {
    const limits = new InviteLimits(RULES);
    for (let i = 0; i < count; i++) limits.sent('a', i * 10 * S);
    return limits;
  };

  it('lets a player send five in ten minutes, a guest three, and says how long to wait', () => {
    expect(sentTimes(4).waitS('a', false, 40 * S)).toBe(0);
    expect(sentTimes(5).waitS('a', false, 40 * S)).toBe(560);
    expect(sentTimes(2).waitS('a', true, 20 * S)).toBe(0);
    expect(sentTimes(3).waitS('a', true, 20 * S)).toBe(580);
    // The next one is free when the oldest of the five is ten minutes old, not when all are.
    expect(sentTimes(5).waitS('a', false, 599_001)).toBe(1);
    expect(sentTimes(5).waitS('a', false, 600 * S)).toBe(0);
    expect(sentTimes(5).waitS('b', false, 40 * S)).toBe(0);
  });

  it('is silent after two „Teď ne“ in a row; a yes between them forgets the first', () => {
    const limits = sentTimes(2);
    limits.answered('a', false, 20 * S);
    limits.answered('a', true, 21 * S);
    limits.answered('a', false, 22 * S);
    expect(limits.waitS('a', false, 22 * S)).toBe(0);
    limits.answered('a', false, 23 * S);
    expect(limits.waitS('a', false, 23 * S)).toBe(600);
    expect(limits.waitS('a', false, 623 * S)).toBe(0);
    // The count begins again.
    limits.sent('a', 630 * S);
    limits.answered('a', false, 631 * S);
    expect(limits.waitS('a', false, 631 * S)).toBe(0);
  });

  it('forgets accounts that wait for nothing', () => {
    const limits = sentTimes(2);
    limits.answered('a', false, 20 * S);
    limits.answered('a', false, 20 * S);
    limits.sent('b', 615 * S);
    expect(limits.size).toBe(2); // „a“ is silent until 620 s
    limits.sent('b', 621 * S);
    expect(limits.size).toBe(1);
  });
});

describe('cards nobody answers', () => {
  it('two in a row to the same person leave that one alone for ten minutes, and nobody else', () => {
    const limits = new InviteLimits(RULES);
    limits.unanswered('a', 'x', 60 * S);
    expect(limits.waitForS('a', 'x', 60 * S)).toBe(0);
    limits.unanswered('a', 'x', 120 * S);
    expect(limits.waitForS('a', 'x', 120 * S)).toBe(600);
    expect(limits.waitForS('a', 'y', 120 * S)).toBe(0);
    expect(limits.waitForS('b', 'x', 120 * S)).toBe(0);
    expect(limits.waitForS('a', 'x', 720 * S)).toBe(0);
    // Afterwards it begins again.
    limits.unanswered('a', 'x', 780 * S);
    expect(limits.waitForS('a', 'x', 780 * S)).toBe(0);
  });

  it('are forgotten with any answer', () => {
    const limits = new InviteLimits(RULES);
    limits.unanswered('a', 'x', 0);
    limits.heard('a', 'x');
    limits.unanswered('a', 'x', 60 * S);
    expect(limits.waitForS('a', 'x', 60 * S)).toBe(0);
    limits.sent('a', 700 * S);
    expect(limits.size).toBe(1);
  });
});

describe('Wishes', () => {
  it('knows who parted on purpose, either way round, until a card or its time', () => {
    const wishes = new Wishes(600 * S);
    wishes.part('b', 'a', 0, 1800 * S);
    expect(wishes.haveParted('a', 'b', 1799 * S)).toBe(true);
    expect(wishes.haveParted('a', 'b', 1800 * S)).toBe(false);
    expect(wishes.haveParted('a', 'c', 0)).toBe(false);
    wishes.meet('a', 'b');
    expect(wishes.haveParted('b', 'a', 0)).toBe(false);
  });

  it('works once, for the names of the last wish, and not for ever', () => {
    const wishes = new Wishes(600 * S);
    wishes.add('alfa', ['beta', 'gama'], 0);
    expect(wishes.has('alfa', 'beta', 599 * S)).toBe(true);
    expect(wishes.has('alfa', 'delta', 0)).toBe(false);
    expect(wishes.has('beta', 'alfa', 0)).toBe(false);
    wishes.grant('alfa', 'beta');
    expect(wishes.has('alfa', 'beta', 1)).toBe(false);
    expect(wishes.has('alfa', 'gama', 1)).toBe(true);
    expect(wishes.has('alfa', 'gama', 600 * S)).toBe(false);
    wishes.add('alfa', ['delta'], 1);
    expect(wishes.has('alfa', 'gama', 2)).toBe(false);
    wishes.forget('alfa');
    expect(wishes.has('alfa', 'delta', 2)).toBe(false);
  });
});
