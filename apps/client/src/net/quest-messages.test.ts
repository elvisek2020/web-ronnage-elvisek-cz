import { describe, expect, it } from 'vitest';
import {
  toQuestCompleted,
  toQuestLog,
  toQuestRejected,
  toQuestUpdate,
  toQuestUseState,
} from './quest-messages';

const ENTRY = { questId: 'quest.a', period: '', stage: 1, counts: { a: 2 }, points: { b: [0, 3] } };

describe('quest messages of the client (M6.1)', () => {
  it('reads a whole log and leaves out what it cannot read', () => {
    const log = {
      available: true,
      day: '2026-12-23',
      resetInS: 60,
      acceptedToday: 1,
      active: [ENTRY, { questId: 7 }, { questId: 'quest.b', stage: -1 }],
      done: ['quest.x', 'quest.x', 5, 'quest.y'],
      doneToday: ['contract.a'],
    };
    expect(toQuestLog(log)).toEqual({ ...log, active: [ENTRY], done: ['quest.x', 'quest.y'] });
    expect(toQuestLog({ available: false })).toEqual({
      available: false,
      day: '',
      resetInS: 0,
      acceptedToday: 0,
      active: [],
      done: [],
      doneToday: [],
    });
    for (const bad of [null, [], {}, { available: 'yes' }]) expect(toQuestLog(bad)).toBeNull();
  });

  it('keeps the newest ids of a list that is too long', () => {
    const done = Array.from({ length: 600 }, (_, index) => `quest.q${index}`);
    expect(toQuestLog({ available: true, done })?.done).toEqual(done.slice(-512));
  });

  it('takes an update only with the entry it talks about', () => {
    const update = { change: 'stage', questId: 'quest.a', entry: ENTRY };
    expect(toQuestUpdate(update)).toEqual(update);
    expect(toQuestUpdate({ change: 'abandoned', questId: 'quest.a', entry: ENTRY })).toEqual({
      change: 'abandoned',
      questId: 'quest.a',
      entry: null,
    });
    expect(toQuestUpdate({ ...update, entry: null })).toBeNull();
    expect(toQuestUpdate({ ...update, questId: 'quest.b' })).toBeNull();
    expect(toQuestUpdate({ ...update, change: 'magic' })).toBeNull();
  });

  it('reads a completion, also the one that only pays experience', () => {
    const late = {
      questId: 'quest.a',
      period: '',
      xp: 50,
      sp: 4,
      currency: 0,
      items: [],
      next: null,
    };
    expect(toQuestCompleted(late)).toEqual(late);
    expect(
      toQuestCompleted({
        ...late,
        next: 'quest.b',
        items: [{ itemId: 'item.a', qty: 2 }, { itemId: 'item.b', qty: 0 }, 'x'],
      }),
    ).toMatchObject({ next: 'quest.b', items: [{ itemId: 'item.a', qty: 2 }] });
    expect(toQuestCompleted({ xp: 5 })).toBeNull();
  });

  it('takes the words of a refusal from the protocol, never from the wire', () => {
    expect(
      toQuestRejected({
        action: 'turn_in',
        questId: 'quest.a',
        reason: 'bag_full',
        i18nKey: 'evil',
        params: { slots: 2, level: 9 },
      }),
    ).toEqual({
      action: 'turn_in',
      questId: 'quest.a',
      reason: 'bag_full',
      i18nKey: 'error.quest_bag_full',
      params: { slots: 2 },
    });
    // Without its number the text would show a gap.
    expect(toQuestRejected({ action: 'accept', reason: 'level_too_low' })).toEqual({
      action: 'accept',
      reason: 'level_too_low',
      i18nKey: 'error.quest_failed',
    });
    expect(toQuestRejected({ action: 'use', reason: 'toString' })?.reason).toBe('failed');
    expect(toQuestRejected({ action: 'dance', reason: 'busy' })).toBeNull();
  });

  it('reads the start and the end of a channel', () => {
    expect(toQuestUseState({ objectId: 'shard', castMs: 2000, remainingMs: 1500 })).toEqual({
      objectId: 'shard',
      castMs: 2000,
      remainingMs: 1500,
    });
    expect(toQuestUseState({ objectId: null, reason: 'moved' })?.reason).toBe('moved');
    expect(toQuestUseState({ objectId: null })?.reason).toBe('cancelled');
    expect(toQuestUseState({ castMs: 5 })).toBeNull();
  });
});
