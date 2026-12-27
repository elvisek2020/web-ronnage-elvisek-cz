import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BranchRejectedMessage } from '@ronnage/protocol';
import { MutationBudget } from '../inventory/mutation-budget';
import { REQUEST_GAP_MS, REQUEST_TIMEOUT_MS } from '../net/one-request';
import { LessonNet, type LessonOutcome } from './lesson-net';

beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }));
afterEach(() => void vi.useRealTimers());

function setup(sends = true) {
  const sent: unknown[] = [];
  const outcomes: LessonOutcome[] = [];
  const net = new LessonNet({
    send: (type, payload) => {
      if (sends) sent.push([type, payload]);
      return sends;
    },
    inventory: { busy: false },
    budget: new MutationBudget(),
    settled: (outcome) => outcomes.push(outcome),
  });
  return { net, sent, outcomes };
}
const NO: BranchRejectedMessage = { action: 'learn', reason: 'no_sp', i18nKey: 'why' };

describe('one button that is asked for (R3)', () => {
  it('goes out once and is over when the own answer has it', () => {
    const { net, outcomes, sent } = setup();
    expect([net.start(2), net.start(2), net.busy]).toEqual([true, false, true]);
    expect(sent).toEqual([['branch_learn', { rank: 2 }]]);
    // The points went, the button is still to come; and no answer at all.
    net.told({ answer: 'go', rank: 1 });
    net.told(null);
    net.told({ answer: null, rank: 0 });
    expect(net.busy).toBe(true);
    net.told({ answer: 'go', rank: 2 });
    net.told({ answer: 'go', rank: 2 });
    expect([net.busy, outcomes]).toEqual([false, [{ kind: 'done', rank: 2 }]]);
    // The next one keeps the pace of the server.
    net.start(3);
    expect(sent).toHaveLength(1);
    vi.advanceTimersByTime(REQUEST_GAP_MS);
    expect(sent[1]).toEqual(['branch_learn', { rank: 3 }]);
  });

  it('a refusal is its own only while it waits, and never that of an answer at the lamp', () => {
    const { net, outcomes } = setup();
    expect(net.refused(NO)).toBe(false);
    net.start(2);
    expect(net.refused({ ...NO, action: 'choose' })).toBe(false);
    expect(net.refused(NO)).toBe(true);
    expect(outcomes).toEqual([{ kind: 'refused', rank: 2, i18nKey: 'why' }]);
  });

  it('no answer or no connection gives the button back; a new room forgets it', () => {
    const lost = { kind: 'refused', rank: 2, i18nKey: 'ui.branch.learn.no_answer' };
    const late = setup();
    late.net.start(2);
    vi.advanceTimersByTime(REQUEST_TIMEOUT_MS);
    expect([late.outcomes, late.net.busy]).toEqual([[lost], false]);
    const off = setup(false);
    off.net.start(2);
    expect(off.outcomes).toEqual([lost]);
    const gone = setup();
    gone.net.start(2);
    gone.net.reset();
    vi.advanceTimersByTime(REQUEST_TIMEOUT_MS * 2);
    expect(gone.outcomes).toEqual([]);
  });
});
