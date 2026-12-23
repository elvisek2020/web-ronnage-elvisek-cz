import { describe, expect, it, vi } from 'vitest';
import { MutationBudget } from '../inventory/mutation-budget';
import { CLOSED, entry, logOf } from './quest-fixture';
import { QUEST_SEND_GAP_MS, QUEST_TIMEOUT_MS, QuestNet, type QuestOutcome } from './quest-net';

function setup() {
  let now = 0;
  let timer: { run: () => void; at: number } | null = null;
  const sent: [string, unknown][] = [];
  const settled = vi.fn<(outcome: QuestOutcome) => void>();
  const net = new QuestNet({
    send: (type, payload) => {
      sent.push([type, payload]);
      return true;
    },
    budget: new MutationBudget(),
    settled,
    now: () => now,
    setTimer: (run, ms) => (timer = { run, at: now + ms }),
    clearTimer: () => (timer = null),
  });
  const pass = (ms: number) => {
    now += ms;
    if (timer && timer.at <= now) {
      const { run } = timer;
      timer = null;
      run();
    }
  };
  return { net, sent, settled, pass };
}
const HAND_IN = { action: 'turn_in', npcId: 'npc.guard', questId: 'quest.hello' } as const;
const COMPLETED = {
  questId: 'quest.hello',
  period: '',
  xp: 1,
  sp: 0,
  currency: 0,
  items: [],
  next: null,
};

describe('QuestNet (M6.1)', () => {
  it('sends a double click once and ends with the completion', () => {
    const { net, sent, settled } = setup();
    expect(net.start({ ...HAND_IN, choice: 'item.a' })).toBe(true);
    expect(net.start(HAND_IN)).toBe(false);
    expect(sent).toEqual([
      ['quest_turn_in', { npcId: 'npc.guard', questId: 'quest.hello', choice: 'item.a' }],
    ]);
    net.onCompleted({ ...COMPLETED, questId: 'quest.other' });
    expect(net.busy).toBe(true);
    net.onCompleted(COMPLETED);
    expect(net.busy).toBe(false);
    expect(settled.mock.calls[0]?.[0]).toMatchObject({ kind: 'done', completed: COMPLETED });
  });

  it('gives the buttons back after a lost answer; a later completion ends nothing twice', () => {
    const { net, settled } = setup();
    net.start(HAND_IN);
    const failed = { action: 'turn_in', reason: 'failed', i18nKey: 'error.quest_failed' } as const;
    expect(net.onRejected({ ...failed, questId: 'quest.hello' })).toBe(true);
    net.onLog(CLOSED);
    net.onLog(logOf({ done: ['quest.hello'] }));
    net.onCompleted(COMPLETED);
    expect(settled).toHaveBeenCalledTimes(1);
    expect(settled.mock.calls[0]?.[0]).toMatchObject({ kind: 'refused', reason: 'failed' });
  });

  it('gives up after eight seconds of silence', () => {
    const { net, settled, pass } = setup();
    net.start(HAND_IN);
    pass(QUEST_TIMEOUT_MS - 1);
    expect(net.busy).toBe(true);
    pass(1);
    expect(settled.mock.calls[0]?.[0]).toMatchObject({ i18nKey: 'error.quest_failed' });
  });

  it('leaves refusals of other actions and quests to somebody else', () => {
    const { net } = setup();
    const busy = { reason: 'busy', i18nKey: 'error.quest_busy' } as const;
    expect(net.onRejected({ action: 'use', ...busy })).toBe(false);
    net.start(HAND_IN);
    expect(net.onRejected({ action: 'accept', ...busy })).toBe(false);
    expect(net.onRejected({ action: 'turn_in', questId: 'quest.other', ...busy })).toBe(false);
    expect(net.busy).toBe(true);
  });

  it('ends accept and abandon with their change or with a whole log', () => {
    const { net, settled, pass } = setup();
    const id = 'quest.hello';
    net.start({ action: 'accept', npcId: 'npc.reeve', questId: id });
    net.onUpdate({ change: 'progress', questId: id, entry: entry(id) });
    expect(net.busy).toBe(true);
    net.onUpdate({ change: 'accepted', questId: id, entry: entry(id) });
    pass(QUEST_SEND_GAP_MS);
    net.start({ action: 'abandon', questId: id });
    net.onLog(logOf({ active: [entry(id)] }));
    expect(net.busy).toBe(true);
    net.onLog(logOf());
    expect(net.busy).toBe(false);
    expect(settled).toHaveBeenCalledTimes(2);
  });

  it('waits for the rate limit instead of losing the message', () => {
    const { net, sent, pass } = setup();
    net.start({ action: 'abandon', questId: 'quest.hello' });
    net.onUpdate({ change: 'abandoned', questId: 'quest.hello', entry: null });
    net.start({ action: 'abandon', questId: 'quest.caps' });
    expect(sent).toHaveLength(1);
    pass(QUEST_SEND_GAP_MS);
    expect(sent).toHaveLength(2);
    net.reset();
    pass(QUEST_TIMEOUT_MS);
    expect(net.busy).toBe(false);
  });
});
