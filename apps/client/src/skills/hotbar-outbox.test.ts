import type { HotbarEntry } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { applyHotbarSets, dropMessages } from '../ui/hotbar-drag';
import { HOTBAR_ANSWER_MS, HotbarOutbox, type Bar, type HotbarSet } from './hotbar-outbox';

const skill = (name: string): HotbarEntry => ({ type: 'skill', id: `skill.${name}` });
const [a, b, c] = [skill('a'), skill('b'), skill('c')];

function setup(bar: Bar = [a, b, c, null]) {
  const outbox = new HotbarOutbox(bar);
  const sent: HotbarSet[] = [];
  /** The server: takes four at once, four a second. */
  let server = [...bar];
  let answered = 0;
  const send = (set: HotbarSet) => {
    sent.push(set);
    return true;
  };
  return {
    outbox,
    sent,
    swap: (from: number, to: number) =>
      outbox.push(dropMessages(outbox.shown, to, { kind: 'slot', from })),
    flush: (now: number) => outbox.flush(now, send),
    answer: () => {
      const set = sent[answered++];
      if (set) server = applyHotbarSets(server, [set]);
      outbox.confirm(server);
    },
  };
}

describe('HotbarOutbox', () => {
  it('shows a swap at once and never half of it while the answers come', () => {
    const s = setup();
    s.swap(0, 2);
    expect(s.outbox.shown).toEqual([c, b, a, null]);
    expect(s.flush(0)).toBe(HOTBAR_ANSWER_MS);
    expect(s.sent).toHaveLength(2);
    s.answer();
    expect(s.outbox.shown).toEqual([c, b, a, null]);
    s.answer();
    expect(s.outbox.shown).toEqual([c, b, a, null]);
    expect(s.flush(50)).toBeNull();
  });

  it('two quick swaps go out at once, the third waits for the budget and is not lost', () => {
    const s = setup();
    s.swap(0, 1);
    s.swap(1, 2);
    s.swap(2, 3);
    const shown = [...s.outbox.shown];
    let now = 0;
    let wait = s.flush(now);
    expect(s.sent).toHaveLength(4);
    const times: number[] = [];
    while (s.sent.length < 6 && wait !== null) {
      now += wait;
      const before = s.sent.length;
      wait = s.flush(now);
      if (s.sent.length > before) times.push(now);
    }
    // Slower than the 250 ms of the server.
    expect(times).toEqual([334, 667]);
    for (let i = 0; i < 6; i += 1) {
      s.answer();
      expect(s.outbox.shown).toEqual(shown);
    }
  });

  it('a refused change goes back, the others stay', () => {
    const s = setup();
    s.outbox.push([{ slot: 3, entry: a }]);
    s.outbox.push([{ slot: 1, entry: null }]);
    s.flush(0);
    s.outbox.reject(3);
    expect(s.outbox.shown).toEqual([a, null, c, null]);
  });

  it('gives up without an answer, without a connection and in a new room', () => {
    const s = setup();
    s.outbox.push([{ slot: 0, entry: null }]);
    s.flush(0);
    expect(s.flush(HOTBAR_ANSWER_MS)).toBeNull();
    expect(s.outbox.shown).toEqual([a, b, c, null]);
    s.outbox.push([{ slot: 0, entry: null }]);
    expect(s.outbox.flush(HOTBAR_ANSWER_MS, () => false)).toBeNull();
    expect(s.outbox.shown[0]).toEqual(a);
    s.outbox.push([{ slot: 0, entry: null }]);
    s.outbox.reset([b, null, null, null]);
    expect(s.outbox.shown).toEqual([b, null, null, null]);
  });
});
