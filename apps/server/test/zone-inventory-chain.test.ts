/**
 * M6 (docs/milestones/M6.md §9.3, §10): the per-character transaction chain of ZoneInventory without
 * a room: `runExclusive` (for the quest log of M6.1) runs between inventory transactions, settles
 * with its task and never breaks the chain; a buy-back claims its entry, so a second request for the
 * same entry is refused by the DB even when it knows the new revision.
 */
import { randomUUID } from 'node:crypto';
import type { ChestSnapshot } from '@ronnage/shared';
import {
  type CommitPayload,
  createSimulation,
  GAME_MODULES,
  INVENTORY_COMMANDS,
  type InventoryMutation,
} from '@ronnage/sim';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { inventoryRulesOf } from '../src/inventory';
import { createMetrics } from '../src/metrics';
import { createMemoryInventoryRepository } from '../src/persistence/memory-inventory';
import { LEDGER_BUDGET } from '../src/inventory/ledger-budget';
import { ZoneInventory } from '../src/rooms/zone-inventory';
import { ZoneState } from '../src/rooms/zone-state';
import { TEST_ZONE, testContent } from './fixtures';
import { TEST_GUESTS } from './support-guests';
import { counterValue } from './support-room';

const CHARACTER = randomUUID();

const GUEST_LEDGER = TEST_GUESTS.ledger;

function harness() {
  const content = { ...testContent(), guests: TEST_GUESTS };
  const sim = createSimulation({ modules: GAME_MODULES, content, seed: 1, tickMs: 100 });
  const repository = createMemoryInventoryRepository(inventoryRulesOf(content));
  const metrics = createMetrics();
  /** Characters the room knows as bots (M4.19). */
  const bots = new Set<string>();
  /** Accounts that play as guests (G1). */
  const guests = new Set<string>();
  /** Accounts of entities, and the time. */
  const accounts = new Map<number, string>();
  const clock = { nowMs: 1_000_000 };
  const inventory = new ZoneInventory(
    {
      zoneId: TEST_ZONE.id,
      content,
      repository,
      metrics,
      log: pino({ level: 'silent' }),
      sim,
      state: new ZoneState({ zoneId: TEST_ZONE.id, tick: 0, playerCount: 0, characterCount: 0 }),
      now: () => clock.nowMs,
    },
    {
      ownerOf: () => undefined,
      isBotCharacter: (id) => bots.has(id),
      accountOf: (entity) => accounts.get(entity),
      isGuest: (accountId) => guests.has(accountId),
    },
  );
  inventory.subscribe();
  let mutationId = 0;
  /** What the sim emits for a planned mutation of a character. */
  const request = (rest: Partial<InventoryMutation>, characterId = CHARACTER) => {
    mutationId += 1;
    sim.bus.emit('inventory.mutation_requested', {
      mutation: {
        mutationId,
        entity: 1,
        characterId,
        reason: 'gm_grant',
        expectedRevision: 0,
        ops: [{ op: 'currency', delta: 10 }],
        ...rest,
      },
    });
  };
  /** Results the adapter queued for the sim, in order. */
  const commits = () =>
    sim
      .step()
      .commands.filter(({ command }) => command.type === INVENTORY_COMMANDS.commit)
      .map(({ command }) => command.payload as CommitPayload);
  return { repository, inventory, request, commits, metrics, bots, guests, accounts, clock };
}

describe('ZoneInventory.runExclusive', () => {
  it('waits for earlier transactions, holds back later ones and returns the result', async () => {
    const h = harness();
    h.repository.setApplyDelayMs(20);
    const seen: Array<number | undefined> = [];
    const revision = () => h.repository.snapshotOf(CHARACTER)?.revision;
    h.request({ expectedRevision: 0 });
    const result = h.inventory.runExclusive(CHARACTER, async () => {
      seen.push(revision());
      await new Promise((resolve) => setTimeout(resolve, 60));
      seen.push(revision());
      return 'turned in';
    });
    h.request({ expectedRevision: 1 });
    await expect(result).resolves.toBe('turned in');
    // The first transaction was done before the task, the second did not start during it.
    expect(seen).toEqual([1, 1]);
    await h.inventory.idle(CHARACTER);
    expect(revision()).toBe(2);
  });

  it('a rejected task rejects its caller and the chain goes on', async () => {
    const h = harness();
    const failed = h.inventory.runExclusive(CHARACTER, () => Promise.reject(new Error('no DB')));
    h.request({});
    await expect(failed).rejects.toThrow('no DB');
    await h.inventory.idle(CHARACTER);
    expect(h.repository.snapshotOf(CHARACTER)?.revision).toBe(1);
  });

  it('drain waits for it; characters do not wait for each other', async () => {
    const h = harness();
    let release = () => {};
    let done = false;
    const task = h.inventory.runExclusive(CHARACTER, async () => {
      await new Promise<void>((resolve) => (release = resolve));
      done = true;
    });
    await expect(h.inventory.runExclusive(randomUUID(), () => Promise.resolve(1))).resolves.toBe(1);
    expect(done).toBe(false);
    const drained = h.inventory.drain().then(() => done);
    release();
    await task;
    await expect(drained).resolves.toBe(true);
  });
});

describe('ZoneInventory money flow (M4.19)', () => {
  it('leaves out a bot whose transaction commits after it left the world', async () => {
    const h = harness();
    h.repository.setApplyDelayMs(10);
    // No entity of either character is in the world any more.
    const bot = randomUUID();
    h.bots.add(bot);
    h.request({}, bot);
    h.request({ ops: [{ op: 'currency', delta: 7 }] });
    await h.inventory.drain();
    expect(await counterValue(h.metrics.currencyFlow)).toBe(7);
  });
});

describe('ZoneInventory buy-back claim', () => {
  it('the same entry commits once per room, whatever revision the second request knows', async () => {
    const h = harness();
    const back = (entryId: string): Partial<InventoryMutation> => ({
      reason: 'shop_buyback',
      ops: [{ op: 'create', itemId: 'item.x', qty: 1, slot: 'bag:0' }],
      sourceRef: 'npc.test_trader',
      shop: { kind: 'buyback', shopId: 'shop.test_goods', entryId },
    });
    h.request({ ...back('4-0'), expectedRevision: 0 });
    h.request({
      ...back('4-0'),
      ops: [{ op: 'create', itemId: 'item.x', qty: 1, slot: 'bag:1' }],
      expectedRevision: 1,
    });
    await h.inventory.idle(CHARACTER);
    expect(h.commits()).toMatchObject([
      { mutationId: 1, ok: true },
      { mutationId: 2, ok: false, reason: 'already_claimed' },
    ]);
    expect([...h.repository.lootKeys]).toEqual([`buyback:${h.inventory.roomInstanceId}:4-0`]);
    expect(h.repository.snapshotOf(CHARACTER)?.items).toHaveLength(1);
    // The ledger names the NPC, not the claim.
    expect(h.repository.ledger.map((row) => row.sourceRef)).toEqual(['npc.test_trader']);
  });

  it('purchases and sales claim nothing', async () => {
    const h = harness();
    h.request({
      reason: 'shop_sell',
      shop: { kind: 'sell', shopId: 'shop.test_goods', lines: [] },
    });
    await h.inventory.idle(CHARACTER);
    expect(h.commits()).toMatchObject([{ ok: true }]);
    expect(h.repository.lootKeys.size).toBe(0);
  });
});

/** Security review 2026-12-27, penize-1: rows of the ledger are never deleted. */
describe('ZoneInventory and the budget of ledger rows that cost nothing', () => {
  /** Two characters of one account and one of another, each with two weapons, and a swap of them. */
  async function twoWeapons() {
    const h = harness();
    const characters: string[] = [randomUUID(), randomUUID(), randomUUID()];
    ['me', 'me', 'other'].forEach((account, i) => h.accounts.set(i + 1, account));
    const revisions = new Map<string, number>();
    const mutate = async (i: number, change: Partial<InventoryMutation>) => {
      const characterId = characters[i] as string;
      const expectedRevision = revisions.get(characterId) ?? 0;
      h.request({ entity: i + 1, expectedRevision, ...change }, characterId as typeof CHARACTER);
      await h.inventory.idle(characterId);
      const commit = h.commits().at(-1);
      if (commit?.ok) revisions.set(characterId, commit.revision);
      return commit?.ok ? 'ok' : commit?.reason;
    };
    const worn = new Map<number, [string, string]>();
    for (const i of [0, 1, 2]) {
      const ops = [
        { op: 'create' as const, itemId: 'item.mace', qty: 1, slot: 'equip:right_hand' },
        { op: 'create' as const, itemId: 'item.axe', qty: 1, slot: 'bag:0' },
      ];
      expect(await mutate(i, { ops })).toBe('ok');
      const items = h.repository.snapshotOf(characters[i] as string)?.items ?? [];
      const idAt = (slot: string) => items.find((item) => item.slot === slot)?.instanceId ?? '';
      worn.set(i, [idAt('equip:right_hand'), idAt('bag:0')]);
    }
    const swap = async (i: number) => {
      const [held, spare] = worn.get(i) as [string, string];
      const result = await mutate(i, {
        reason: 'equip',
        ops: [
          {
            op: 'swap',
            a: { instanceId: spare, slot: 'bag:0' },
            b: { instanceId: held, slot: 'equip:right_hand' },
          },
        ],
      });
      if (result === 'ok') worn.set(i, [spare, held]);
      return result;
    };
    const gearRows = () => h.repository.ledger.filter(({ reason }) => reason === 'equip').length;
    const characterOf = (i: number) => characters[i] as string;
    return { h: { ...h, characterOf }, mutate, swap, gearRows };
  }

  it('a script that swaps two weapons ends at the budget of the account, whichever character it uses', async () => {
    const { h, mutate, swap, gearRows } = await twoWeapons();
    for (let i = 0; i < 120; i++) expect(await swap(i % 2)).toBe('ok');
    expect(gearRows()).toBe(LEDGER_BUDGET.burst);
    expect([await swap(0), await swap(1)]).toEqual(['too_fast', 'too_fast']);
    expect(gearRows()).toBe(LEDGER_BUDGET.burst);
    // Nobody else is touched, and nothing else of his own.
    expect(await swap(2)).toBe('ok');
    expect(await mutate(0, { reason: 'loot' })).toBe('ok');
    // A swap is two rows, and there is one more every two seconds.
    h.clock.nowMs += 3_900;
    expect(await swap(0)).toBe('too_fast');
    h.clock.nowMs += 100;
    expect([await swap(0), await swap(0)]).toEqual(['ok', 'too_fast']);
    h.clock.nowMs += 86_400_000;
    for (let i = 0; i < 120; i++) expect(await swap(0)).toBe('ok');
    expect(await swap(0)).toBe('too_fast');
  });

  it('selling a thing and taking it back for the same price ends there too, a sale never does', async () => {
    const { h, mutate, swap } = await twoWeapons();
    let entries = 0;
    const sell = (i: number) =>
      mutate(i, {
        reason: 'shop_sell',
        ops: [{ op: 'currency', delta: 6 }],
        shop: { kind: 'sell', shopId: 'shop.test_goods', lines: [] },
      });
    /** The gold back and the thing in the bag. */
    const takeBack = (i: number) =>
      mutate(i, {
        reason: 'shop_buyback',
        ops: [
          { op: 'create', itemId: 'item.pelt', qty: 1, slot: 'bag:1' },
          { op: 'currency', delta: -6 },
        ],
        shop: { kind: 'buyback', shopId: 'shop.test_goods', entryId: `sale-${entries++}` },
      });
    const clear = async (i: number) => {
      const items = h.repository.snapshotOf(h.characterOf(i))?.items ?? [];
      const ops = items
        .filter(({ itemId }) => itemId === 'item.pelt')
        .map(({ instanceId, qty }) => ({ op: 'remove' as const, instanceId, qty }));
      if (ops.length > 0) await mutate(i, { reason: 'destroy', ops });
    };
    // Two rows of the sale and two of taking back: sixty times, whichever character of the account it is.
    for (let n = 0; n < LEDGER_BUDGET.burst / 4; n++) {
      expect([await sell(n % 2), await takeBack(n % 2)]).toEqual(['ok', 'ok']);
      await clear(n % 2);
    }
    expect([await takeBack(0), await takeBack(1)]).toEqual(['too_fast', 'too_fast']);
    // The same budget as that of the weapons, and only of this account.
    expect(await swap(0)).toBe('too_fast');
    expect([await sell(2), await takeBack(2)]).toEqual(['ok', 'ok']);
    for (let i = 0; i < 300; i++) expect(await sell(0)).toBe('ok');
    h.clock.nowMs += 8_000;
    expect([await takeBack(0), await takeBack(0)]).toEqual(['ok', 'too_fast']);
  });

  it('G1: a guest has a smaller one for everything, his chests too; his money is no economy', async () => {
    const { h, mutate, swap } = await twoWeapons();
    h.guests.add('me');
    const before = { chestId: randomUUID(), kind: 'own', revision: 0, currency: 0, items: [] };
    /** The database of this test has no such chest: what matters is whether it was asked. */
    const chest = (i: number, rows: number) =>
      mutate(i, {
        reason: 'chest_put',
        ops: [{ op: 'move', instanceId: randomUUID(), from: 'bag:1', to: 'chest:0' }],
        chest: { action: 'put', before: before as ChestSnapshot, rows },
      });
    expect(await chest(0, GUEST_LEDGER.burst - 2)).toBe('not_found');
    expect([await swap(1), await swap(0), await chest(1, 1)]).toEqual([
      'ok',
      'too_fast',
      'too_fast',
    ]);
    // Two characters more of somebody who is no guest: the sim has counted the rows of his chest already.
    expect([await chest(2, 10_000), await swap(2)]).toEqual(['not_found', 'ok']);
    h.clock.nowMs += 1000 / GUEST_LEDGER.per_s;
    expect([await chest(1, 1), await chest(1, 1)]).toEqual(['not_found', 'too_fast']);
    const flow = () => counterValue(h.metrics.currencyFlow, { direction: 'in', reason: 'loot' });
    const loot = { reason: 'loot', ops: [{ op: 'currency', delta: 7 }] } as const;
    expect(await mutate(0, { ...loot, ops: [...loot.ops] })).toBe('ok');
    expect(await flow()).toBe(0);
    expect(await mutate(2, { ...loot, ops: [...loot.ops] })).toBe('ok');
    expect(await flow()).toBe(7);
  });

  it('is never felt by somebody who changes a weapon for every fight, all evening', async () => {
    const { h, swap } = await twoWeapons();
    for (let i = 0; i < 1800; i++) {
      h.clock.nowMs += 4_000;
      expect(await swap(0)).toBe('ok');
    }
  });
});
