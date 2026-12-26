/**
 * M5 (docs/milestones/M5.md §6.1, §12.1): the in-memory InventoryService against the shared
 * contract cases (inventory.db.test.ts runs the same cases against PostgreSQL), plus its test
 * helpers (`failNext`, `setApplyDelayMs`, `forgetCharacter`, `snapshotOf`, `ledger`, `lootKeys`).
 */
import { randomUUID } from 'node:crypto';
import { bagSlotKey } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import { inventoryRulesOf } from '../src/inventory';
import { createMemoryInventoryRepository } from '../src/persistence/memory-inventory';
import { testContent } from './fixtures';
import {
  CASE_KIT,
  CASE_RULES,
  caseLootKey,
  describeInventoryRepository,
} from './inventory-repository-cases';

describeInventoryRepository('memory InventoryRepository', () => {
  const repo = createMemoryInventoryRepository(CASE_RULES);
  const forgotten = randomUUID();
  repo.forgetCharacter(forgotten);
  return Promise.resolve({
    repo,
    newCharacter: () => Promise.resolve(randomUUID()),
    missingCharacter: () => Promise.resolve(forgotten),
    ledgerOf: (characterId) =>
      Promise.resolve(repo.ledger.filter((row) => row.characterId === characterId)),
    isClaimed: (lootKey) => Promise.resolve(repo.lootKeys.has(lootKey)),
    answerOf: () => Promise.resolve(null),
  });
});

describe('memory InventoryRepository helpers', () => {
  it('snapshotOf is null until the character was loaded or changed, then a copy', async () => {
    const repo = createMemoryInventoryRepository(CASE_RULES);
    const id = randomUUID();
    expect(repo.snapshotOf(id)).toBeNull();
    const loaded = await repo.load(id, CASE_KIT);
    expect(repo.snapshotOf(id)).toEqual(loaded);
    const copy = repo.snapshotOf(id);
    copy?.items.pop();
    expect(repo.snapshotOf(id)).toEqual(loaded);
  });

  it('failNext fails exactly the next apply with that reason, writing nothing', async () => {
    const repo = createMemoryInventoryRepository(CASE_RULES);
    const id = randomUUID();
    await repo.load(id, []);
    repo.failNext('db_error');
    const key = caseLootKey();
    expect(
      await repo.apply({
        characterId: id,
        reason: 'loot',
        expectedRevision: 0,
        ops: [{ op: 'currency', delta: 5 }],
        lootKey: key,
      }),
    ).toMatchObject({ ok: false, reason: 'db_error' });
    expect(repo.lootKeys.has(key)).toBe(false);
    expect(repo.ledger).toHaveLength(0);
    expect(
      await repo.apply({
        characterId: id,
        reason: 'loot',
        expectedRevision: 0,
        ops: [{ op: 'currency', delta: 5 }],
        lootKey: key,
      }),
    ).toMatchObject({ ok: true, revision: 1 });
    expect(repo.lootKeys.has(key)).toBe(true);
  });

  it('failNext on load: not_found → null, any other reason rejects (one shot)', async () => {
    const repo = createMemoryInventoryRepository(CASE_RULES);
    const id = randomUUID();
    repo.failNext('not_found');
    expect(await repo.load(id, CASE_KIT)).toBeNull();
    repo.failNext('db_error');
    await expect(repo.load(id, CASE_KIT)).rejects.toThrow(/db_error/);
    expect((await repo.load(id, CASE_KIT))?.items).toHaveLength(2);
  });

  it('forgetCharacter: load → null, apply → not_found, stored state dropped', async () => {
    const repo = createMemoryInventoryRepository(CASE_RULES);
    const id = randomUUID();
    await repo.load(id, CASE_KIT);
    repo.forgetCharacter(id);
    expect(repo.snapshotOf(id)).toBeNull();
    expect(await repo.load(id, CASE_KIT)).toBeNull();
    expect(
      await repo.apply({
        characterId: id,
        reason: 'gm_grant',
        expectedRevision: 1,
        ops: [{ op: 'currency', delta: 1 }],
      }),
    ).toMatchObject({ ok: false, reason: 'not_found' });
  });

  it('setApplyDelayMs keeps transactions in flight and still serialises one character', async () => {
    const repo = createMemoryInventoryRepository(CASE_RULES);
    const id = randomUUID();
    await repo.load(id, []);
    repo.setApplyDelayMs(20);
    const started = Date.now();
    let settled = false;
    const first = repo
      .apply({
        characterId: id,
        reason: 'gm_grant',
        expectedRevision: 0,
        ops: [{ op: 'create', itemId: 'item.test_herb', qty: 1, slot: bagSlotKey(0) }],
      })
      .then((result) => {
        settled = true;
        return result;
      });
    const second = repo.apply({
      characterId: id,
      reason: 'gm_grant',
      expectedRevision: 1,
      ops: [{ op: 'currency', delta: 3 }],
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(settled).toBe(false);
    expect(await first).toMatchObject({ ok: true, revision: 1 });
    expect(await second).toMatchObject({ ok: true, revision: 2 });
    expect(Date.now() - started).toBeGreaterThanOrEqual(35);
    repo.setApplyDelayMs(0);
    expect(() => repo.setApplyDelayMs(-1)).toThrow(RangeError);
  });

  it('works with the rules of the test content (bag size and stack limits)', async () => {
    const content = testContent();
    const rules = inventoryRulesOf(content);
    expect(rules.bagSlots).toBe(content.balance.inventory.slots);
    const repo = createMemoryInventoryRepository(rules);
    const id = randomUUID();
    await repo.load(id, []);
    expect(
      await repo.apply({
        characterId: id,
        reason: 'gm_grant',
        expectedRevision: 0,
        ops: [{ op: 'create', itemId: 'item.unknown', qty: 2, slot: bagSlotKey(0) }],
      }),
    ).toMatchObject({ ok: false, reason: 'invalid_state' });
    expect(
      await repo.apply({
        characterId: id,
        reason: 'gm_grant',
        expectedRevision: 0,
        ops: [{ op: 'create', itemId: 'item.unknown', qty: 1, slot: bagSlotKey(rules.bagSlots) }],
      }),
    ).toMatchObject({ ok: false, reason: 'invalid_state' });
  });
});
