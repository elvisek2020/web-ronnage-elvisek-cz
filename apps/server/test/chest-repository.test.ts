/**
 * M6.5 (ADR 0083): the chests of the in-memory InventoryService against the shared contract cases (chest.db.test.ts runs
 * the same ones against PostgreSQL), its locks and its helpers.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createMemoryInventoryRepository } from '../src/persistence/memory-inventory';
import { inventoryRulesOf } from '../src/inventory';
import {
  CHEST_CASE_RULES,
  describeChestRepository,
  give,
  moveInput,
  open,
} from './chest-repository-cases';
import { testContent } from './fixtures';

function memoryHarness() {
  const accounts = new Map<string, string>();
  const repo = createMemoryInventoryRepository(CHEST_CASE_RULES, {
    accountOf: (characterId) => accounts.get(characterId) ?? 'nobody',
  });
  const forgotten = randomUUID();
  repo.forgetCharacter(forgotten);
  return {
    repo,
    newAccount: () => Promise.resolve(randomUUID()),
    newCharacter(accountId: string) {
      const id = randomUUID();
      accounts.set(id, accountId);
      return Promise.resolve(id);
    },
    missingCharacter: () => Promise.resolve(forgotten),
    ledgerOf: (ids: readonly string[]) =>
      Promise.resolve(
        repo.ledger
          .filter((row) => ids.includes(row.characterId))
          .map((row) => ({ ...row, chestId: row.chestId ?? null })),
      ),
  };
}

describeChestRepository('memory InventoryRepository: chests', () =>
  Promise.resolve(memoryHarness()),
);

describe('memory chests: locks and helpers', () => {
  it('two characters take one thing at the same time: one wins, the other sees a changed chest', async () => {
    const h = memoryHarness();
    const account = await h.newAccount();
    const [a, b] = [await h.newCharacter(account), await h.newCharacter(account)];
    const [sword = ''] = await give(h.repo, a, [['item.test_sword', 1]]);
    const view = await open(h.repo, a);
    await h.repo.apply(
      moveInput(a, view, view.shared, 'chest_put', [
        { op: 'move', instanceId: sword, from: 'bag:0', to: 'chest:0' },
      ]),
    );
    h.repo.setApplyDelayMs(10);
    const results = await Promise.all(
      [a, b].map(async (who) => {
        const mine = await open(h.repo, who);
        return h.repo.apply(
          moveInput(who, mine, mine.shared, 'chest_take', [
            { op: 'move', instanceId: sword, from: 'chest:0', to: 'bag:1' },
          ]),
        );
      }),
    );
    expect(results.map((result) => (result.ok ? 'ok' : result.reason)).sort()).toEqual([
      'chest_conflict',
      'ok',
    ]);
    expect(h.repo.chestOf(a, 'shared')).toMatchObject({ revision: 2, items: [] });
    expect(h.repo.chestOf(randomUUID(), 'own')).toBeNull();
  });

  it('without `accountOf` every character is alone; failNext also meets openChests', async () => {
    const repo = createMemoryInventoryRepository(CHEST_CASE_RULES);
    const [a, b] = [randomUUID(), randomUUID()];
    expect((await open(repo, a)).shared.chestId).not.toBe((await open(repo, b)).shared.chestId);
    repo.failNext('db_error');
    await expect(repo.openChests(a)).rejects.toThrow(/db_error/);
    repo.failNext('not_found');
    expect(await repo.openChests(a)).toBeNull();
    repo.forgetCharacter(a);
    expect(await repo.openChests(a)).toBeNull();
  });

  it('the places come from balance.chest; without it a chest has none', () => {
    const content = testContent();
    const chest = {
      enabled: true,
      own_slots: 12,
      shared_slots: 30,
      shared_put_min_level: 5,
      ledger_burst: 240,
      ledger_per_s: 4,
    };
    const { chest: _none, ...without } = content.balance;
    expect(inventoryRulesOf({ ...content, balance: without }).chestPlaces).toBeUndefined();
    expect(inventoryRulesOf({ ...content, balance: { ...without, chest } }).chestPlaces).toEqual({
      own: 12,
      shared: 30,
    });
  });
});
