/**
 * M6 (docs/milestones/M6.md §9.3, §10): the per-character transaction chain of ZoneInventory without
 * a room: `runExclusive` (for the quest log of M6.1) runs between inventory transactions, settles
 * with its task and never breaks the chain; a buy-back claims its entry, so a second request for the
 * same entry is refused by the DB even when it knows the new revision.
 */
import { randomUUID } from 'node:crypto';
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
import { ZoneInventory } from '../src/rooms/zone-inventory';
import { ZoneState } from '../src/rooms/zone-state';
import { TEST_ZONE, testContent } from './fixtures';
import { counterValue } from './support-room';

const CHARACTER = randomUUID();

function harness() {
  const content = testContent();
  const sim = createSimulation({ modules: GAME_MODULES, content, seed: 1, tickMs: 100 });
  const repository = createMemoryInventoryRepository(inventoryRulesOf(content));
  const metrics = createMetrics();
  /** Characters the room knows as bots (M4.19). */
  const bots = new Set<string>();
  const inventory = new ZoneInventory(
    {
      zoneId: TEST_ZONE.id,
      content,
      repository,
      metrics,
      log: pino({ level: 'silent' }),
      sim,
      state: new ZoneState({ zoneId: TEST_ZONE.id, tick: 0, playerCount: 0, characterCount: 0 }),
    },
    { ownerOf: () => undefined, isBotCharacter: (id) => bots.has(id) },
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
  return { repository, inventory, request, commits, metrics, bots };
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
