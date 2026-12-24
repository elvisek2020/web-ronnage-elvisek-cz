import { describe, expect, it, vi } from 'vitest';
import { CLOSED, entry, logOf, TEST_DAY, testStore } from './quest-fixture';
import { HAND_IN } from './quest-store';

const completed = (questId: string, over = {}) => ({
  questId,
  period: '',
  xp: 10,
  sp: 1,
  currency: 5,
  items: [],
  next: null,
  ...over,
});

describe('QuestLogStore (M6.1)', () => {
  it('knows nothing before the first open log', () => {
    const { store } = testStore();
    expect(store.who()).toBeNull();
    store.applyLog(CLOSED);
    expect(store.who()).toBeNull();
    expect(store.markOf('npc.reeve')).toBeNull();
    store.applyLog(logOf());
    expect(store.who()?.day).toBe(TEST_DAY);
    expect(store.markOf('npc.reeve')).toEqual({ kind: 'main', trivial: false });
  });

  it('has no views without a catalog and catches up when it loads', () => {
    const { store } = testStore({ catalog: null });
    store.applyLog(logOf({ active: [entry('quest.hello')] }));
    expect(store.who()).toBeNull();
  });

  it('keeps the tracked quests while the log is closed', () => {
    const { store } = testStore();
    store.applyLog(logOf());
    store.applyUpdate({ change: 'accepted', questId: 'quest.hello', entry: entry('quest.hello') });
    store.applyLog(CLOSED);
    expect(store.tracked()).toEqual(['quest.hello']);
    store.applyLog(logOf({ active: [entry('quest.hello')] }));
    expect(store.tracked()).toEqual(['quest.hello']);
    // Finished somewhere else in the meantime.
    store.applyLog(logOf({ done: ['quest.hello'] }));
    expect(store.tracked()).toEqual([]);
  });

  it('puts a new step of the story first, a side quest last', () => {
    const { store } = testStore();
    store.applyLog(logOf());
    for (const questId of ['quest.caps', 'quest.hello', 'quest.later']) {
      store.applyUpdate({ change: 'accepted', questId, entry: entry(questId) });
    }
    expect(store.tracked()).toEqual(['quest.hello', 'quest.caps', 'quest.later']);
  });

  it('replaces an entry and never adds to it', () => {
    const { store } = testStore();
    store.applyLog(
      logOf({ active: [entry('quest.wolves', { stage: 1, counts: { a: 1, b: 2 } })] }),
    );
    store.applyUpdate({
      change: 'progress',
      questId: 'quest.wolves',
      entry: entry('quest.wolves', { stage: 1, counts: { a: 1, b: 3 } }),
    });
    expect(store.goals('quest.wolves', false)).toMatchObject([
      { id: 'b', have: 3, need: 3, done: true },
      { id: 'c', have: 0, need: 2, done: false },
    ]);
  });

  it('counts goods in the bag only, never worn ones', () => {
    const { store, carry } = testStore();
    store.applyLog(logOf({ active: [entry('quest.caps')] }));
    carry('item.test_draught', 5, 'equip:head');
    expect(store.goals('quest.caps')).toMatchObject([{ have: 0, need: 3 }]);
    carry('item.test_draught', 5);
    expect(store.goals('quest.caps')).toMatchObject([{ have: 3, need: 3, done: true }]);
    expect(store.isReady('quest.caps')).toBe(true);
    expect(store.questNeeding('item.test_draught')).toBe('quest.caps');
    expect(store.questNeeding('item.test_cap')).toBeNull();
    // M4.18: what the sale list keeps back.
    expect([store.piecesNeeded('item.test_draught'), store.piecesNeeded('item.test_cap')]).toEqual([
      3, 0,
    ]);
    expect([store.isEverAsked('item.test_draught'), store.isEverAsked('item.test_cap')]).toEqual([
      true,
      false,
    ]);
  });

  it('says once that a quest can be handed in, and points at it', () => {
    const { store, carry } = testStore();
    const ready = vi.fn();
    store.onReady = ready;
    carry('item.test_draught', 1);
    store.applyLog(logOf({ active: [entry('quest.hello'), entry('quest.caps')] }));
    expect(store.tracked()).toEqual(['quest.hello', 'quest.caps']);
    carry('item.test_draught', 3);
    carry('item.test_draught', 4);
    expect(ready.mock.calls).toEqual([['quest.caps']]);
    expect(store.tracked()[0]).toBe('quest.caps');
  });

  it('is silent about quests that were ready when the log opened', () => {
    const { store, carry, bag } = testStore();
    const ready = vi.fn();
    store.onReady = ready;
    const log = logOf({ active: [entry('quest.caps')] });
    store.applyLog(log);
    // The bag comes after the log.
    carry('item.test_draught', 3);
    expect(ready).not.toHaveBeenCalled();
    // A quick return: the new room empties the bag first.
    store.close();
    bag.reset();
    store.applyLog(log);
    carry('item.test_draught', 3);
    expect(ready).not.toHaveBeenCalled();
  });

  it('takes a completion twice and after the log that already lists it', () => {
    const { store } = testStore();
    store.applyLog(logOf({ active: [entry('quest.hello')] }));
    store.applyCompleted(completed('quest.hello'));
    store.applyLog(CLOSED);
    store.applyLog(logOf({ done: ['quest.hello'] }));
    store.applyCompleted(completed('quest.hello', { currency: 0 }));
    expect([...(store.who()?.done ?? [])]).toEqual(['quest.hello']);
    expect(store.markOf('npc.guard')).toEqual({ kind: 'main', trivial: false });
  });

  it('counts the contracts of the day: accepting adds, dropping takes back', () => {
    const { store } = testStore();
    store.applyLog(logOf());
    const id = 'contract.wolves';
    store.applyUpdate({ change: 'accepted', questId: id, entry: entry(id) });
    expect(store.who()?.acceptedToday).toBe(1);
    store.applyUpdate({ change: 'abandoned', questId: id, entry: null });
    expect(store.who()?.acceptedToday).toBe(0);
    store.applyUpdate({ change: 'accepted', questId: id, entry: entry(id) });
    store.applyCompleted(completed(id, { period: TEST_DAY }));
    expect(store.who()).toMatchObject({ acceptedToday: 1 });
    expect(store.who()?.doneToday.has(id)).toBe(true);
    // Yesterday's contract does not count today.
    store.applyLog(logOf({ active: [entry(id, { period: '2026-12-22' })] }));
    expect(store.who()?.acceptedToday).toBe(0);
    store.applyCompleted(completed(id, { period: '2026-12-22' }));
    expect(store.who()?.doneToday.size).toBe(0);
  });

  it('gives the world the open points and the wanted creatures of tracked quests', () => {
    const { store } = testStore();
    store.applyLog(
      logOf({
        active: [entry('quest.wolves', { stage: 1, counts: { a: 1, c: 1 }, points: { c: [1] } })],
      }),
    );
    expect(store.openObjects()).toMatchObject([
      { objectId: 'shard', points: [{ index: 0 }, { index: 2 }] },
    ]);
    expect(store.openObjects()).toBe(store.openObjects());
    expect([...store.wantedMobs()]).toEqual(['mob.wolf']);
    store.setTracked('quest.wolves', false);
    expect(store.wantedMobs().size).toBe(0);
    expect(store.openObjects()).toHaveLength(1);
  });

  it('ends the steps with the hand-in when somebody else takes the quest', () => {
    const { store } = testStore();
    store.applyLog(logOf({ active: [entry('quest.hello'), entry('quest.caps')] }));
    expect(store.steps('quest.hello').at(-1)).toMatchObject({
      id: HAND_IN,
      text: 'ui.quests.turn_in_other(npc.guard.name)',
      later: true,
    });
    expect(store.steps('quest.caps')).toHaveLength(store.goals('quest.caps').length);
  });

  it('refuses a fifth tracked quest', () => {
    const { store } = testStore();
    store.applyLog(logOf());
    for (const id of ['quest.a', 'quest.b', 'quest.c', 'quest.d']) {
      expect(store.setTracked(id, true)).toBe(true);
    }
    expect(store.setTracked('quest.e', true)).toBe(false);
    store.trackFirst('quest.c');
    expect(store.tracked()).toEqual(['quest.c', 'quest.a', 'quest.b', 'quest.d']);
  });

  it('tells its listeners after every change, and only then', () => {
    const { store, carry } = testStore();
    carry('item.other', 0);
    const listener = vi.fn();
    const stop = store.subscribe(listener);
    store.applyLog(logOf());
    store.setLevel(3);
    carry('item.other', 0);
    expect(listener).toHaveBeenCalledTimes(1);
    store.setLevel(4);
    stop();
    store.setLevel(5);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
