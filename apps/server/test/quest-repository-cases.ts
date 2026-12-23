/**
 * M6.1 (ADR 0051, docs/milestones/M6.1.md §7.2–§7.4): contract cases of the three writers of a quest
 * log, shared by the memory repositories (quest-repository.test.ts) and PostgreSQL
 * (quest-repository.db.test.ts): `QuestRepository`, `InventoryRepository.apply` with `quest` and
 * `CharacterRepository.saveState` with `questXp`. Not a test file itself.
 */
import { bagSlotKey, ledgerTotals, snapshotTotals, totalsEqual } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import type { ActiveQuestRow, QuestRepository, QuestRowKey } from '../src/characters/quests';
import type { CharacterRepository, CharacterStateUpdate } from '../src/characters/types';
import type { InventoryRepository } from '../src/inventory/types';
import type { CaseLedgerRow } from './inventory-repository-cases';

export interface QuestRepoHarness {
  readonly quests: QuestRepository;
  /** Built with `CASE_RULES` of inventory-repository-cases.ts. */
  readonly inventory: InventoryRepository;
  readonly characters: CharacterRepository;
  /** A new, existing character (version 1, no items). */
  newCharacter(): Promise<string>;
  ledgerOf(characterId: string): Promise<CaseLedgerRow[]>;
}

const DAY = '2026-12-23';
const SINCE = { contractsSince: '2026-12-22' };
const HERB = 'item.test_herb';

const running = (over: Partial<ActiveQuestRow> = {}): ActiveQuestRow => ({
  questId: 'quest.test_herbs',
  period: '',
  stage: 0,
  counts: {},
  points: {},
  ...over,
});
const stateOf = (characterId: string, expectedVersion: number): CharacterStateUpdate => ({
  characterId,
  expectedVersion,
  zoneId: 'zone.test',
  x: 1,
  z: 2,
  heading: 0,
  hp: 10,
  mp: 5,
  level: 1,
  xp: 60,
  sp: 5,
  leftWorld: false,
});

export function describeQuestRepositories(
  name: string,
  create: () => Promise<QuestRepoHarness>,
): void {
  /** A hand-in: 2 herbs and 5 gold for `quest`. */
  const handIn = (
    h: QuestRepoHarness,
    characterId: string,
    expectedRevision: number,
    quest: QuestRowKey = { questId: 'quest.test_herbs', period: '' },
    slot = 0,
  ) =>
    h.inventory.apply({
      characterId,
      reason: 'quest_reward',
      expectedRevision,
      ops: [
        { op: 'create', itemId: HERB, qty: 2, slot: bagSlotKey(slot) },
        { op: 'currency', delta: 5 },
      ],
      sourceRef: `quest:${quest.questId}`,
      quest: { ...quest, xp: 60, sp: 5 },
    });
  const verified = async (h: QuestRepoHarness, characterId: string) => {
    const stored = await h.inventory.load(characterId, []);
    const ledger = await h.ledgerOf(characterId);
    expect(stored && totalsEqual(ledgerTotals(ledger), snapshotTotals(stored))).toBe(true);
    return stored!;
  };

  describe(name, () => {
    describe('running quests', () => {
      it('insert, update and remove touch exactly the row they name', async () => {
        const h = await create();
        const id = await h.newCharacter();
        expect(await h.quests.load(id, SINCE)).toEqual({
          active: [],
          done: [],
          contractsDone: [],
          unpaid: [],
        });
        await h.quests.saveActive(id, { insert: [running()] });
        await h.quests.saveActive(id, {
          insert: [running({ questId: 'contract.test_cull', period: DAY })],
        });
        // Taken already: the counters of the running row stay.
        const later = running({ stage: 1, counts: { a: 4, b: 2 }, points: { b: [0, 3] } });
        await h.quests.saveActive(id, { update: [later] });
        await h.quests.saveActive(id, { insert: [running()] });
        // No such row: nothing appears.
        await h.quests.saveActive(id, {
          update: [
            running({ questId: 'quest.never_taken', stage: 1 }),
            running({ questId: 'contract.test_cull', period: '2026-12-22', stage: 1 }),
          ],
          remove: [{ questId: 'quest.test_herbs', period: DAY }],
        });
        expect((await h.quests.load(id, SINCE)).active).toEqual([
          later,
          running({ questId: 'contract.test_cull', period: DAY }),
        ]);
        // One batch: remove, then insert (abandoned yesterday's contract, took it again today).
        await h.quests.saveActive(id, {
          remove: [
            { questId: 'contract.test_cull', period: DAY },
            { questId: 'quest.test_herbs', period: '' },
          ],
          insert: [running({ questId: 'contract.test_cull', period: '2026-12-24' })],
        });
        expect((await h.quests.load(id, SINCE)).active).toEqual([
          running({ questId: 'contract.test_cull', period: '2026-12-24' }),
        ]);
      });

      it('nothing to write is no error, characters do not see each other', async () => {
        const h = await create();
        const [a, b] = [await h.newCharacter(), await h.newCharacter()];
        await h.quests.saveActive(a, {});
        await h.quests.saveActive(a, { insert: [running()] });
        expect((await h.quests.load(b, SINCE)).active).toEqual([]);
      });
    });

    describe('hand-in', () => {
      it('stores reward, ledger and done row together and ends the running quest', async () => {
        const h = await create();
        const id = await h.newCharacter();
        await h.quests.saveActive(id, {
          insert: [running(), running({ questId: 'quest.other' })],
        });
        const result = await handIn(h, id, 0);
        expect(result).toMatchObject({ ok: true, revision: 1 });
        expect(await h.quests.load(id, SINCE)).toEqual({
          active: [running({ questId: 'quest.other' })],
          done: ['quest.test_herbs'],
          contractsDone: [],
          unpaid: [{ questId: 'quest.test_herbs', period: '', xp: 60, sp: 5 }],
        });
        expect(await verified(h, id)).toMatchObject({ currency: 5 });
        const ledger = await h.ledgerOf(id);
        expect(new Set(ledger.map((row) => row.txId)).size).toBe(1);
        for (const row of ledger) {
          expect(row).toMatchObject({
            reason: 'quest_reward',
            sourceRef: 'quest:quest.test_herbs',
          });
        }
      });

      it('a late counter or a late insert never brings a finished quest back', async () => {
        const h = await create();
        const id = await h.newCharacter();
        await h.quests.saveActive(id, { insert: [running()] });
        await handIn(h, id, 0);
        await h.quests.saveActive(id, {
          insert: [running()],
          update: [running({ counts: { a: 1 } })],
        });
        expect((await h.quests.load(id, SINCE)).active).toEqual([]);
        // Another day of the same contract is another completion.
        const contract = { questId: 'contract.test_cull', period: DAY };
        await handIn(h, id, 1, contract, 1);
        await h.quests.saveActive(id, {
          insert: [running(contract), running({ ...contract, questId: 'contract.test_pelts' })],
        });
        await h.quests.saveActive(id, { insert: [running({ ...contract, period: '2026-12-24' })] });
        expect((await h.quests.load(id, SINCE)).active.map((r) => [r.questId, r.period])).toEqual([
          ['contract.test_pelts', DAY],
          ['contract.test_cull', '2026-12-24'],
        ]);
      });

      it('again: already_claimed, nothing written; a contract once per day', async () => {
        const h = await create();
        const id = await h.newCharacter();
        expect(await handIn(h, id, 0)).toMatchObject({ ok: true });
        expect(await handIn(h, id, 1, undefined, 1)).toMatchObject({
          ok: false,
          reason: 'already_claimed',
        });
        const contract = (period: string) => ({ questId: 'contract.test_cull', period });
        expect(await handIn(h, id, 1, contract(DAY), 1)).toMatchObject({ ok: true, revision: 2 });
        expect(await handIn(h, id, 2, contract(DAY), 2)).toMatchObject({
          ok: false,
          reason: 'already_claimed',
        });
        expect(await handIn(h, id, 2, contract('2026-12-24'), 2)).toMatchObject({ ok: true });
        expect(await verified(h, id)).toMatchObject({ revision: 3, currency: 15 });
        expect(await h.quests.load(id, SINCE)).toMatchObject({
          done: ['quest.test_herbs'],
          contractsDone: [contract(DAY), contract('2026-12-24')],
        });
      });

      it('a refused transaction leaves no done row', async () => {
        const h = await create();
        const id = await h.newCharacter();
        await h.quests.saveActive(id, { insert: [running()] });
        expect(await handIn(h, id, 7)).toMatchObject({ ok: false, reason: 'conflict' });
        // A place outside the bag.
        expect(await handIn(h, id, 0, undefined, 99)).toMatchObject({
          ok: false,
          reason: 'invalid_state',
        });
        expect(await h.quests.load(id, SINCE)).toMatchObject({
          active: [running()],
          done: [],
          unpaid: [],
        });
        expect(await handIn(h, id, 0)).toMatchObject({ ok: true });
      });

      it('20 parallel hand-ins of one quest: exactly one succeeds', async () => {
        const h = await create();
        const id = await h.newCharacter();
        await h.quests.saveActive(id, { insert: [running()] });
        // Each one learns the new revision on a conflict and tries again, like a retry would.
        const attempt = async (n: number) => {
          for (let revision = 0; revision < 5;) {
            const result = await handIn(h, id, revision, undefined, n % 6);
            if (result.ok) return 'ok';
            if (result.reason !== 'conflict') return result.reason;
            revision = (await h.inventory.load(id, []))!.revision;
          }
          return 'gave up';
        };
        const results = await Promise.all(Array.from({ length: 20 }, (_, n) => attempt(n)));
        expect(results.filter((r) => r === 'ok')).toHaveLength(1);
        expect(results.filter((r) => r === 'already_claimed')).toHaveLength(19);
        expect(await verified(h, id)).toMatchObject({ revision: 1, currency: 5 });
        expect(await h.quests.load(id, SINCE)).toMatchObject({ active: [], unpaid: [{ xp: 60 }] });
      });

      it('counters written all the time never break or revive a hand-in', async () => {
        const h = await create();
        const id = await h.newCharacter();
        await h.quests.saveActive(id, { insert: [running()] });
        const writes = Array.from({ length: 10 }, (_, n) =>
          h.quests.saveActive(id, { update: [running({ counts: { a: n + 1 } })] }),
        );
        const [result] = await Promise.all([handIn(h, id, 0), ...writes]);
        expect(result).toMatchObject({ ok: true });
        expect(await h.quests.load(id, SINCE)).toMatchObject({
          active: [],
          done: ['quest.test_herbs'],
        });
      });
    });

    describe('XP marks', () => {
      it('the save that contains the XP marks exactly the rows it names', async () => {
        const h = await create();
        const id = await h.newCharacter();
        await handIn(h, id, 0);
        const contract = { questId: 'contract.test_cull', period: DAY };
        await handIn(h, id, 1, contract, 1);
        const questXp = [{ questId: 'quest.test_herbs', period: '' }];
        // A stale version writes nothing at all.
        expect(await h.characters.saveState({ ...stateOf(id, 5), questXp })).toEqual({
          ok: false,
          reason: 'version_conflict',
        });
        expect((await h.quests.load(id, SINCE)).unpaid).toHaveLength(2);
        expect(await h.characters.saveState({ ...stateOf(id, 1), questXp })).toEqual({
          ok: true,
          version: 2,
        });
        expect((await h.quests.load(id, SINCE)).unpaid).toEqual([{ ...contract, xp: 60, sp: 5 }]);
        // Marking twice and a key without a row are harmless.
        const more = [...questXp, contract, { questId: 'quest.unknown', period: '' }];
        expect(await h.characters.saveState({ ...stateOf(id, 2), questXp: more })).toMatchObject({
          ok: true,
        });
        expect((await h.quests.load(id, SINCE)).unpaid).toEqual([]);
        expect((await h.quests.load(id, SINCE)).done).toEqual(['quest.test_herbs']);
      });

      it('an unpaid contract is found however old it is, and never cleaned up', async () => {
        const h = await create();
        const id = await h.newCharacter();
        const old = { questId: 'contract.test_cull', period: '1999-01-01' };
        const paid = { questId: 'contract.test_pelts', period: '1999-01-01' };
        await handIn(h, id, 0, old, 0);
        await handIn(h, id, 1, paid, 1);
        await handIn(h, id, 2, undefined, 2);
        await h.characters.saveState({
          ...stateOf(id, 1),
          questXp: [paid, { questId: 'quest.test_herbs', period: '' }],
        });
        expect(await h.quests.load(id, SINCE)).toMatchObject({
          contractsDone: [],
          unpaid: [{ ...old, xp: 60, sp: 5 }],
        });
        expect(await h.quests.deleteContractsBefore('1999-01-02')).toBeGreaterThanOrEqual(1);
        expect(await h.quests.load(id, { contractsSince: '1990-01-01' })).toMatchObject({
          done: ['quest.test_herbs'],
          contractsDone: [old],
          unpaid: [old],
        });
      });
    });
  });
}
