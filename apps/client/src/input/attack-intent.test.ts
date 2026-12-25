import { CLIENT_MESSAGE_RATE_LIMITS } from '@ronnage/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ATTACK_SENDS_PER_SECOND, AttackIntentSender, TimedAttackSender } from './attack-intent';

const INTERVAL_MS = 1000 / ATTACK_SENDS_PER_SECOND;

/** Offers, and marks what goes out as sent (like `App.sendAttack`). */
function click(sender: AttackIntentSender, id: number, nowMs: number): number | null {
  const now = sender.offer(id, nowMs);
  if (now !== null) sender.markSent(now);
  return now;
}

describe('AttackIntentSender (M4.8 review fix correctness-1)', () => {
  it('stays below the server attack limit', () => {
    expect(ATTACK_SENDS_PER_SECOND).toBeLessThan(CLIENT_MESSAGE_RATE_LIMITS.attack);
  });

  it('sends the first click at once and throttles the rest', () => {
    const sender = new AttackIntentSender();
    expect(click(sender, 7, 0)).toBe(7);
    expect(click(sender, 7, 50)).toBeNull();
    expect(sender.pending).toBe(7);
    expect(sender.nextDueInMs(50)).toBe(INTERVAL_MS - 50);
    expect(sender.due(100)).toBeNull();
    expect(sender.due(INTERVAL_MS)).toBe(7);
    expect(sender.pending).toBeNull();
    expect(sender.nextDueInMs(INTERVAL_MS)).toBeNull();
  });

  it('never sends more than the cap per second under click spam', () => {
    const sender = new AttackIntentSender();
    const sent: number[] = [];
    for (let now = 0; now < 1000; now += 20) {
      const id = now % 40 === 0 ? 1 : 2; // alternating targets, 50 clicks/s
      if (click(sender, id, now) !== null) sent.push(now);
      const due = sender.due(now);
      if (due !== null) {
        sender.markSent(due);
        sent.push(now);
      }
    }
    expect(sent.length).toBeLessThanOrEqual(ATTACK_SENDS_PER_SECOND);
  });

  it('a quick target switch is never lost: the latest clicked target wins', () => {
    const sender = new AttackIntentSender();
    expect(click(sender, 1, 0)).toBe(1);
    sender.autoAttack(1);
    expect(click(sender, 2, 30)).toBeNull();
    expect(click(sender, 3, 60)).toBeNull();
    expect(sender.pending).toBe(3);
    expect(sender.due(INTERVAL_MS)).toBe(3);
  });

  it('skips a click on the target the server already auto-attacks', () => {
    const sender = new AttackIntentSender();
    expect(click(sender, 5, 0)).toBe(5);
    // Not confirmed yet: a re-click after the interval still goes out (re-plan).
    expect(click(sender, 5, INTERVAL_MS)).toBe(5);
    sender.autoAttack(5);
    expect(click(sender, 5, 10 * INTERVAL_MS)).toBeNull();
    expect(sender.pending).toBeNull();
    // A pending switch is cancelled by a click back on the attacked target.
    expect(click(sender, 6, 10 * INTERVAL_MS + 1)).toBe(6);
    sender.autoAttack(6);
    expect(click(sender, 5, 10 * INTERVAL_MS + 2)).toBeNull();
    expect(sender.pending).toBe(5);
    expect(click(sender, 6, 10 * INTERVAL_MS + 3)).toBeNull();
    expect(sender.pending).toBeNull();
  });

  it('a switch waits for the new confirmation before skipping', () => {
    const sender = new AttackIntentSender();
    click(sender, 1, 0);
    sender.autoAttack(1);
    expect(click(sender, 2, INTERVAL_MS)).toBe(2);
    // The old confirmation does not count for the new target.
    expect(click(sender, 2, 2 * INTERVAL_MS)).toBe(2);
    sender.autoAttack(2);
    expect(click(sender, 2, 3 * INTERVAL_MS)).toBeNull();
    sender.autoAttack(null); // target died or ran out of reach
    expect(click(sender, 2, 4 * INTERVAL_MS)).toBe(2);
  });

  it('an own movement intent forgets the attack and drops the pending one', () => {
    const sender = new AttackIntentSender();
    click(sender, 1, 0);
    sender.autoAttack(1);
    expect(click(sender, 2, 10)).toBeNull();
    sender.superseded();
    expect(sender.pending).toBeNull();
    expect(sender.nextDueInMs(20)).toBeNull();
    // A stale `auto_attack` of the old target does not make the next click skip.
    sender.autoAttack(1);
    expect(click(sender, 1, INTERVAL_MS)).toBe(1);
  });

  it('reset forgets everything (new room, death)', () => {
    const sender = new AttackIntentSender();
    click(sender, 1, 0);
    sender.autoAttack(1);
    click(sender, 2, 10);
    sender.reset();
    expect(sender.pending).toBeNull();
    expect(click(sender, 1, INTERVAL_MS)).toBe(1);
  });
});

describe('TimedAttackSender', () => {
  afterEach(() => void vi.useRealTimers());

  it('sends the waiting attack when its time has come, the newest one, and none after a reset', () => {
    vi.useFakeTimers();
    const send = vi.fn();
    const sender = new TimedAttackSender(send);
    const offer = (id: number) => {
      sender.offer(id, performance.now());
      sender.schedule();
    };
    offer(1);
    offer(2);
    offer(3);
    vi.advanceTimersByTime(INTERVAL_MS - 1);
    expect(send).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(send.mock.calls).toEqual([[3]]);
    offer(4);
    sender.reset();
    vi.advanceTimersByTime(10 * INTERVAL_MS);
    expect(send).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
});
