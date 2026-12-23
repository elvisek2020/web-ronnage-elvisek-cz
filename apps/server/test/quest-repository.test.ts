/** M6.1 (ADR 0051): the in-memory quest stores against the shared cases, and the pure log changes. */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  composeQuestChanges,
  EMPTY_QUEST_LOG,
  mergeQuestLog,
  type ActiveQuestRow,
} from '../src/characters/quests';
import { createMemoryCharacterRepository } from '../src/persistence/memory';
import { createMemoryInventoryRepository } from '../src/persistence/memory-inventory';
import {
  createMemoryQuestRepository,
  createMemoryQuestStore,
} from '../src/persistence/memory-quests';
import { CASE_RULES } from './inventory-repository-cases';
import { describeQuestRepositories } from './quest-repository-cases';

describeQuestRepositories('memory quest stores', () => {
  const quests = createMemoryQuestStore();
  const inventory = createMemoryInventoryRepository(CASE_RULES, { quests });
  const characters = createMemoryCharacterRepository({ quests });
  let n = 0;
  return Promise.resolve({
    quests: createMemoryQuestRepository(quests),
    inventory,
    characters,
    async newCharacter() {
      n += 1;
      const created = await characters.create(
        {
          accountId: randomUUID(),
          name: `Hrdina${n}`,
          nameKey: `hrdina${n}`,
          classId: 'class.warden',
          zoneId: 'zone.test',
          x: 1,
          z: 2,
          hp: 10,
          mp: 5,
        },
        1,
      );
      if (!created.ok) throw new Error(created.reason);
      return created.character.id;
    },
    ledgerOf: (characterId) =>
      Promise.resolve(inventory.ledger.filter((row) => row.characterId === characterId)),
  });
});

const row = (questId: string, over: Partial<ActiveQuestRow> = {}): ActiveQuestRow => ({
  questId,
  period: '',
  stage: 0,
  counts: {},
  points: {},
  ...over,
});

describe('composeQuestChanges', () => {
  it('keeps the newest state of every quest', () => {
    const composed = composeQuestChanges(
      { insert: [row('quest.a')], update: [row('quest.b', { stage: 1 })] },
      { update: [row('quest.a', { counts: { a: 1 } }), row('quest.b', { stage: 2 })] },
    );
    // `quest.a` may be stored already (a lost answer), so its counters also go as an update.
    expect(composed).toEqual({
      remove: [],
      insert: [row('quest.a', { counts: { a: 1 } })],
      update: [row('quest.a', { counts: { a: 1 } }), row('quest.b', { stage: 2 })],
    });
  });

  it('a removed quest leaves only its removal; taken again it starts from zero', () => {
    const gone = composeQuestChanges(
      { insert: [row('quest.a')], update: [row('quest.a', { stage: 1 })] },
      { remove: [{ questId: 'quest.a', period: '' }] },
    );
    expect(gone).toEqual({
      remove: [{ questId: 'quest.a', period: '' }],
      insert: [],
      update: [],
    });
    expect(composeQuestChanges(gone, { insert: [row('quest.a')] })).toEqual({
      ...gone,
      insert: [row('quest.a')],
    });
  });
});

describe('mergeQuestLog', () => {
  const stored = {
    ...EMPTY_QUEST_LOG,
    active: [row('quest.a'), row('quest.b'), row('contract.c', { period: '2026-12-22' })],
    done: ['quest.d'],
    contractsDone: [{ questId: 'contract.e', period: '2026-12-23' }],
  };

  it('shows what the DB will hold once the pending changes are written', () => {
    const merged = mergeQuestLog(stored, {
      remove: [
        { questId: 'quest.a', period: '' },
        { questId: 'contract.c', period: '2026-12-22' },
      ],
      insert: [row('contract.c', { period: '2026-12-23' }), row('quest.d')],
      update: [row('quest.b', { stage: 1 }), row('quest.unknown', { stage: 1 })],
    });
    expect(merged.active).toEqual([
      row('quest.b', { stage: 1 }),
      row('contract.c', { period: '2026-12-23' }),
    ]);
    expect(merged.done).toEqual(['quest.d']);
  });

  it('a running row of a finished quest is dropped, also of an unpaid one', () => {
    const merged = mergeQuestLog(
      {
        ...stored,
        active: [
          row('quest.d'),
          row('contract.e', { period: '2026-12-23' }),
          row('contract.e2', { period: '2026-01-01' }),
          row('quest.b'),
        ],
        unpaid: [{ questId: 'contract.e2', period: '2026-01-01', xp: 1, sp: 0 }],
      },
      {},
    );
    expect(merged.active).toEqual([row('quest.b')]);
  });
});
