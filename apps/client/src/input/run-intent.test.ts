import { describe, expect, it } from 'vitest';
import { RUN_SENDS_PER_SECOND, RunIntentSender } from './run-intent';

const GAP = 1000 / RUN_SENDS_PER_SECOND;

describe('RunIntentSender', () => {
  it('sends the first value and then only changes', () => {
    const sender = new RunIntentSender();
    expect(sender.update(false, 0)).toBe(false);
    sender.markSent(false);
    expect(sender.update(false, 1000)).toBeNull();
    expect(sender.update(true, 2000)).toBe(true);
  });

  it('coalesces fast changes, the latest value wins', () => {
    const sender = new RunIntentSender();
    expect(sender.update(true, 0)).toBe(true);
    sender.markSent(true);
    expect(sender.update(false, 10)).toBeNull();
    expect(sender.nextDueInMs(10)).toBeCloseTo(GAP - 10);
    expect(sender.due(100)).toBeNull();
    expect(sender.due(GAP)).toBe(false);
    sender.markSent(false);
    expect(sender.due(GAP * 3)).toBeNull();
  });

  it('drops a pending change that was undone', () => {
    const sender = new RunIntentSender();
    sender.update(true, 0);
    sender.markSent(true);
    expect(sender.update(false, 10)).toBeNull();
    expect(sender.update(true, 20)).toBeNull();
    expect(sender.nextDueInMs(20)).toBeNull();
    expect(sender.due(GAP * 2)).toBeNull();
  });

  it('never sends more than RUN_SENDS_PER_SECOND per second', () => {
    const sender = new RunIntentSender();
    let sends = 0;
    let run = false;
    for (let now = 0; now < 1000; now += 20) {
      run = !run;
      const value = sender.update(run, now) ?? sender.due(now);
      if (value !== null) {
        sends += 1;
        sender.markSent(value);
      }
    }
    expect(sends).toBeLessThanOrEqual(RUN_SENDS_PER_SECOND);
  });

  it('force re-sends an unchanged value (after self) and reset forgets the server value', () => {
    const sender = new RunIntentSender();
    sender.update(true, 0);
    sender.markSent(true);
    expect(sender.update(true, 5000, true)).toBe(true);
    sender.markSent(true);
    sender.reset();
    expect(sender.update(true, 5001)).toBeNull();
    expect(sender.due(6000)).toBe(true);
  });

  it('a move_to carrying the pending value settles it', () => {
    const sender = new RunIntentSender();
    sender.update(false, 0);
    sender.markSent(false);
    expect(sender.update(true, 10)).toBeNull();
    sender.markSent(true);
    expect(sender.due(GAP * 2)).toBeNull();
  });
});
