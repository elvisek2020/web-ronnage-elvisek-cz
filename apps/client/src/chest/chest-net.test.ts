import type { ChestDeltaMessage } from '@ronnage/protocol';
import { describe, expect, it, vi } from 'vitest';
import { MutationBudget } from '../inventory/mutation-budget';
import {
  CHEST_REREAD_MS,
  CHEST_SEND_GAP_MS,
  CHEST_SORT_GAP_MS,
  CHEST_TIMEOUT_MS,
  ChestNet,
  type Checked,
  type ChestRequest,
} from './chest-net';

const put = (...ids: string[]): ChestRequest => ({
  kind: 'put',
  chest: 'own',
  lines: ids.map((instanceId) => ({ instanceId, qty: 1 })),
});
const DONE: ChestDeltaMessage = {
  chest: 'own',
  revision: 2,
  upserted: [],
  removed: [],
  mine: true,
};

function setup() {
  let now = 0;
  let timer: { run: () => void; at: number } | null = null;
  const sent: [string, unknown][] = [];
  const ended: string[] = [];
  let answers = true;
  let bagBusy = false;
  let revision = 1;
  const check = vi.fn((request: ChestRequest): Checked => ({ request }));
  const net = new ChestNet({
    send: (type, payload) => {
      sent.push([type, payload]);
      return answers;
    },
    npcId: 'npc.keeper',
    budget: new MutationBudget(),
    bagBusy: () => bagBusy,
    revision: () => revision,
    check,
    changed: () => {},
    settled: ({ kind }, refused) => ended.push(`${kind} ${refused?.key ?? 'done'}`),
    now: () => now,
    setTimer: (run, ms) => (timer = { run, at: now + ms }),
    clearTimer: () => (timer = null),
  });
  return {
    net,
    sent,
    ended,
    check,
    lines: () =>
      sent
        .map(([, payload]) => (payload as { lines?: { instanceId: string }[] }).lines ?? [])
        .map((lines) => lines.map(({ instanceId }) => instanceId).join('')),
    pass(ms: number) {
      const end = now + ms;
      while (timer && timer.at <= end) {
        const { run, at } = timer;
        now = at;
        timer = null;
        run();
      }
      now = end;
    },
    deaf: () => (answers = false),
    holdBag: (on: boolean) => (bagBusy = on),
    /** `chest_open`; `on` = the chest went on. */
    reread(on = true) {
      if (on) revision += 1;
      net.onOpen();
    },
  };
}

describe('moves of the chests, one at a time', () => {
  it('what is asked while one runs waits; whole things going the same way become one batch', () => {
    const s = setup();
    s.net.ask(put('a'));
    for (const id of ['b', 'c', 'd']) expect(s.net.ask(put(id))).toBe(true);
    s.net.ask({ kind: 'take', chest: 'own', lines: [{ instanceId: 'x', qty: 2 }] });
    expect(s.lines()).toEqual(['a']);
    expect(['a', 'c', 'x', 'z'].map((id) => s.net.carries(id))).toEqual([true, true, true, false]);
    s.net.onDelta({ ...DONE, mine: false });
    expect(s.ended).toEqual([]);
    s.net.onDelta(DONE);
    s.pass(CHEST_SEND_GAP_MS);
    expect(s.lines()).toEqual(['a', 'bcd']);
    s.net.onDelta(DONE);
    s.pass(CHEST_SEND_GAP_MS);
    expect(s.sent.at(-1)).toEqual([
      'chest_take',
      { npcId: 'npc.keeper', chest: 'own', lines: [{ instanceId: 'x', qty: 2 }] },
    ]);
    s.reread();
    expect([s.net.busy, s.ended.length]).toEqual([false, 3]);
  });

  it('a thing on its way is not asked for again; named places, money and parts of a chest go alone', () => {
    const s = setup();
    s.net.ask(put('a'));
    expect(s.net.ask(put('a'))).toBe(false);
    s.net.ask({ ...put('b'), lines: [{ instanceId: 'b', qty: 1, to: 'chest:4' }] } as ChestRequest);
    s.net.ask(put('c'));
    s.net.ask({ kind: 'put', chest: 'shared', lines: [], gold: 30 });
    s.net.ask({ kind: 'move', chest: 'own', from: 'chest:1', to: 'chest:2' });
    s.net.ask({ kind: 'move', chest: 'own', from: 'chest:1', to: 'chest:2', qty: 3 });
    for (let i = 0; i < 5; i += 1) {
      s.net.onDelta(DONE);
      s.pass(1_000);
    }
    expect(s.sent.map(([type, payload]) => `${type} ${JSON.stringify(payload)}`)).toEqual([
      'chest_put {"npcId":"npc.keeper","chest":"own","lines":[{"instanceId":"a","qty":1}]}',
      'chest_put {"npcId":"npc.keeper","chest":"own","lines":[{"instanceId":"b","qty":1,"to":"chest:4"}]}',
      'chest_put {"npcId":"npc.keeper","chest":"own","lines":[{"instanceId":"c","qty":1}]}',
      'chest_put {"npcId":"npc.keeper","chest":"shared","lines":[],"gold":30}',
      'chest_move {"npcId":"npc.keeper","chest":"own","from":"chest:1","to":"chest:2"}',
      'chest_move {"npcId":"npc.keeper","chest":"own","from":"chest:1","to":"chest:2","qty":3}',
    ]);
  });

  it('what waited is looked at again before it goes: changed, without a word, or refused', () => {
    const s = setup();
    s.net.ask(put('a'));
    s.net.ask(put('b', 'c'));
    s.net.ask({ kind: 'sort', chest: 'own' });
    s.check.mockReturnValueOnce({ why: null });
    s.net.onDelta(DONE);
    s.pass(CHEST_SEND_GAP_MS);
    expect(s.sent.map(([type]) => type)).toEqual(['chest_put', 'chest_sort']);
    expect(s.ended).toEqual(['put done']);
    s.net.ask(put('d'));
    s.net.ask({ kind: 'sort', chest: 'own' });
    s.check.mockReturnValueOnce({ why: { key: 'ui.chest.chest_full' } });
    s.reread();
    s.pass(CHEST_SEND_GAP_MS);
    // A refusal empties the line.
    expect(s.ended).toEqual(['put done', 'sort done', 'put ui.chest.chest_full']);
    expect(s.net.busy).toBe(false);
  });

  it('a refusal of the server ends only its own action and empties the line', () => {
    const s = setup();
    s.net.ask(put('a'));
    s.net.ask(put('b'));
    s.net.onRejected({ action: 'sort', reason: 'busy', i18nKey: 'k' });
    expect(s.net.busy).toBe(true);
    s.net.onRejected({ action: 'put', reason: 'changed', i18nKey: 'error.chest.changed' });
    s.pass(CHEST_TIMEOUT_MS);
    expect([s.ended, s.lines()]).toEqual([['put error.chest.changed'], ['a']]);
  });

  it('chests that are read again answer only what they show; a sort is answered by any', () => {
    const s = setup();
    s.net.ask(put('a'));
    // The other character of the account lost an answer: its reading comes here as well.
    s.reread(false);
    expect([s.net.busy, s.ended]).toEqual([true, []]);
    s.net.onDelta(DONE);
    s.net.ask({ kind: 'sort', chest: 'own' });
    s.pass(CHEST_SEND_GAP_MS);
    s.reread(false);
    expect(s.ended).toEqual(['put done', 'sort done']);
  });

  it('after `changed` and `failed` the next one waits for the new picture, but not for ever', () => {
    const s = setup();
    s.net.ask(put('a'));
    s.net.onRejected({ action: 'put', reason: 'changed', i18nKey: 'k' });
    s.net.ask(put('b'));
    s.pass(CHEST_REREAD_MS - 1);
    expect(s.lines()).toEqual(['a']);
    s.reread();
    // Its own answer is still to come, and it was looked at again on the new picture.
    expect([s.lines(), s.ended, s.check.mock.calls.length]).toEqual([['a', 'b'], ['put k'], 1]);
    s.net.onRejected({ action: 'put', reason: 'failed', i18nKey: 'k' });
    s.net.ask(put('c'));
    s.pass(CHEST_REREAD_MS);
    expect(s.lines()).toEqual(['a', 'b', 'c']);
    // What the window itself knows to be right needs no reading.
    s.net.onRejected({ action: 'put', reason: 'busy', i18nKey: 'k' });
    s.net.ask(put('d'));
    s.pass(CHEST_SEND_GAP_MS);
    expect(s.lines()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('nobody answers, nothing goes out, the window closes', () => {
    const s = setup();
    s.net.ask(put('a'));
    s.pass(CHEST_TIMEOUT_MS);
    expect(s.ended).toEqual(['put ui.chest.no_answer']);
    s.net.ask(put('b'));
    s.net.reset();
    s.pass(CHEST_TIMEOUT_MS);
    expect([s.ended.length, s.net.busy]).toEqual([1, false]);
    s.deaf();
    s.net.ask(put('c'));
    expect(s.ended.at(-1)).toBe('put ui.chest.no_answer');
  });

  it('keeps to the rates: the gap, sorting once a second, the budget, a bag that waits itself', () => {
    const s = setup();
    s.net.ask({ kind: 'sort', chest: 'own' });
    s.reread();
    s.net.ask({ kind: 'sort', chest: 'own' });
    s.pass(CHEST_SORT_GAP_MS - 1);
    expect(s.sent).toHaveLength(1);
    s.pass(1);
    expect(s.sent).toHaveLength(2);
    s.reread();
    s.holdBag(true);
    s.net.ask(put('a'));
    s.pass(3 * CHEST_SEND_GAP_MS);
    expect(s.sent).toHaveLength(2);
    s.holdBag(false);
    s.pass(CHEST_SEND_GAP_MS);
    expect(s.sent).toHaveLength(3);
    // Twenty quick moves: never more than the bucket of the server lets through.
    const before = s.sent.length;
    for (let i = 0; i < 20; i += 1) {
      s.net.onDelta(DONE);
      s.net.ask(put(`t${i}`));
      s.pass(CHEST_SEND_GAP_MS);
    }
    expect(s.sent.length - before).toBeLessThanOrEqual(6 + 2 * 20 * (CHEST_SEND_GAP_MS / 1_000));
  });
});
