import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BuckleRejectedMessage, BuckleTemperMessage } from '@ronnage/protocol';
import { MutationBudget } from '../inventory/mutation-budget';
import { BUCKLE_SEND_GAP_MS, BUCKLE_TIMEOUT_MS, BuckleNet, type BuckleOutcome } from './buckle-net';

const STEP: BuckleTemperMessage = { slot: 'head', step: 1, total: 20 };
beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }));
afterEach(() => void vi.useRealTimers());

function setup({ sends = true, busy = false } = {}) {
  const sent: unknown[] = [];
  const outcomes: BuckleOutcome[] = [];
  const inventory = { busy };
  const net = new BuckleNet({
    send: (type, payload) => {
      if (sends) sent.push([type, payload]);
      return sends;
    },
    model: { loaded: true },
    inventory,
    budget: new MutationBudget(),
    settled: (outcome) => outcomes.push(outcome),
  });
  return { net, sent, outcomes, inventory };
}

describe('one step that is asked for (V3)', () => {
  it('goes out once and is over when the server says the buckle has it', () => {
    const { net, sent, outcomes } = setup();
    expect([net.start(STEP), net.start(STEP), net.busy]).toEqual([true, false, true]);
    expect(sent).toEqual([['buckle_temper', STEP]]);
    // The steps of another place, or as before.
    net.told({ feet: 1 });
    expect(net.busy).toBe(true);
    net.told({ head: 1 });
    expect([net.busy, outcomes]).toEqual([false, [{ kind: 'done', request: STEP }]]);
    net.told({ head: 1 });
    vi.advanceTimersByTime(BUCKLE_TIMEOUT_MS * 2);
    expect(outcomes).toHaveLength(1);
  });

  it('a refusal ends it with its own words; without a request it belongs to nobody', () => {
    const { net, outcomes } = setup();
    const no: BuckleRejectedMessage = {
      ...{ reason: 'not_enough_gold', i18nKey: 'why', params: { missing: 3 } },
      slot: 'head',
    };
    expect(net.refused(no)).toBe(false);
    net.start(STEP);
    expect(net.refused(no)).toBe(true);
    expect(outcomes).toEqual([
      { kind: 'refused', request: STEP, i18nKey: 'why', params: { missing: 3 } },
    ]);
  });

  it('no answer gives the button back and is never asked again by itself', () => {
    const { net, sent, outcomes } = setup();
    net.start(STEP);
    vi.advanceTimersByTime(BUCKLE_TIMEOUT_MS);
    expect(outcomes).toMatchObject([{ kind: 'refused', i18nKey: 'ui.buckles.no_answer' }]);
    vi.advanceTimersByTime(BUCKLE_TIMEOUT_MS * 3);
    expect(sent).toHaveLength(1);
  });

  it('keeps the limit of the server: the next one waits for its second, and for a change of the bag', () => {
    const { net, sent, inventory } = setup();
    net.start(STEP);
    net.told({ head: 1 });
    net.start({ ...STEP, step: 2 });
    vi.advanceTimersByTime(BUCKLE_SEND_GAP_MS - 60);
    expect(sent).toHaveLength(1);
    inventory.busy = true;
    vi.advanceTimersByTime(1000);
    expect(sent).toHaveLength(1);
    inventory.busy = false;
    vi.advanceTimersByTime(1000);
    expect(sent).toHaveLength(2);
  });

  it('says at once when nothing can go out, and forgets with the talk', () => {
    const deaf = setup({ sends: false });
    deaf.net.start(STEP);
    expect([deaf.net.busy, deaf.outcomes.length]).toEqual([false, 1]);
    const { net, outcomes } = setup();
    net.start(STEP);
    net.reset();
    net.told({ head: 1 });
    vi.advanceTimersByTime(BUCKLE_TIMEOUT_MS);
    expect([net.busy, outcomes]).toEqual([false, []]);
  });
});
