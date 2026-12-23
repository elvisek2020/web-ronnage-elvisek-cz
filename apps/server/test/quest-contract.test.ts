/** M6.1 step 0 (ADR 0051): the frozen server contracts of the quest log. */
import { QUEST_REJECT_REASONS, QUEST_USE_END_REASONS } from '@ronnage/protocol';
import { QUESTS_ERRORS, SIM_QUEST_USE_END_REASONS } from '@ronnage/sim';
import { describe, expect, it } from 'vitest';
import {
  type ActiveQuestRow,
  decodeQuestProgress,
  encodeQuestProgress,
  EMPTY_QUEST_LOG,
} from '../src/characters/quests';
import {
  createMemoryQuestRepository,
  createMemoryQuestStore,
} from '../src/persistence/memory-quests';

const row = (over: Partial<ActiveQuestRow> = {}): ActiveQuestRow => ({
  questId: 'quest.test_herbs',
  period: '',
  stage: 0,
  counts: {},
  points: {},
  ...over,
});
const since = { contractsSince: '2026-12-23' };

describe('quest vocabulary', () => {
  it('is the same in the sim and on the wire', () => {
    expect(Object.keys(QUESTS_ERRORS).sort()).toEqual(Object.keys(QUEST_REJECT_REASONS).sort());
    expect(SIM_QUEST_USE_END_REASONS).toEqual(QUEST_USE_END_REASONS);
  });
});

describe('stored progress', () => {
  it('round-trips counters and used points', () => {
    const progress = { counts: { a: 3, b: 2 }, points: { b: [0, 3] } };
    const stored = encodeQuestProgress(progress);
    expect(stored).toEqual({ a: 3, b: { n: 2, p: [0, 3] } });
    expect(decodeQuestProgress(JSON.parse(JSON.stringify(stored)))).toEqual(progress);
  });

  it.each([null, [], 'x', { a: -1 }, { a: 1.5 }, { a: { n: 1 } }, { a: { p: [1] } }])(
    'reads %j as nothing done',
    (stored) => {
      expect(decodeQuestProgress(stored)).toEqual({ counts: {}, points: {} });
    },
  );
});

describe('memory quest repository', () => {
  it('stores accepted quests, only updates running ones and removes the exact period', async () => {
    const repo = createMemoryQuestRepository();
    expect(await repo.load('c1', since)).toEqual(EMPTY_QUEST_LOG);
    await repo.saveActive('c1', { insert: [row()] });
    await repo.saveActive('c1', { update: [row({ counts: { a: 1 }, points: { a: [2] } })] });
    await repo.saveActive('c1', { update: [row({ questId: 'quest.gone', stage: 1 })] });
    await repo.saveActive('c1', {
      remove: [{ questId: 'quest.test_herbs', period: '2026-12-23' }],
    });
    expect((await repo.load('c1', since)).active).toEqual([
      row({ counts: { a: 1 }, points: { a: [2] } }),
    ]);
    await repo.saveActive('c1', { remove: [row()] });
    expect((await repo.load('c1', since)).active).toEqual([]);
  });

  it('never brings back a finished quest and reports what is unpaid', async () => {
    const store = createMemoryQuestStore();
    const repo = createMemoryQuestRepository(store);
    const done = { xp: 60, sp: 5, xpApplied: false };
    store.done.set(
      'c1',
      new Map([
        ['quest.test_herbs|', { questId: 'quest.test_herbs', period: '', ...done }],
        [
          'contract.test_cull|2026-12-23',
          { questId: 'contract.test_cull', period: '2026-12-23', ...done, xpApplied: true },
        ],
        [
          'contract.test_cull|2026-12-01',
          { questId: 'contract.test_cull', period: '2026-12-01', ...done, xpApplied: true },
        ],
      ]),
    );
    await repo.saveActive('c1', { insert: [row()], update: [row({ stage: 1 })] });
    expect(await repo.load('c1', since)).toEqual({
      active: [],
      done: ['quest.test_herbs'],
      contractsDone: [{ questId: 'contract.test_cull', period: '2026-12-23' }],
      unpaid: [{ questId: 'quest.test_herbs', period: '', xp: 60, sp: 5 }],
    });
    expect(await repo.deleteContractsBefore('2026-12-10')).toBe(1);
    expect((await repo.load('c1', since)).done).toEqual(['quest.test_herbs']);
  });
});
