/**
 * M5 inventory through the zone room (docs/milestones/M5.md §6.3, §12.1 server/W2): full
 * `inventory` after `self` (starter kit granted once), equip / unequip / move / destroy / use as
 * DB transactions with ledger rows before the sim applies them (`inventory_delta`), `stats` and
 * the weapon other players see, rejections with params, DB failure (`failed`, nothing changed),
 * revision conflict (resync with a full `inventory`), relog, takeover and a room restart with the
 * same repository. Runs against the in-memory InventoryService (persistence/memory-inventory.ts).
 */
import { randomUUID } from 'node:crypto';
import type { ContentBundle } from '@ronnage/content-schema';
import {
  ERROR_CODES,
  type InventoryDeltaMessage,
  type InventoryMessage,
  type InventoryRejectedMessage,
  type SelfMessage,
  type StatsMessage,
  type VitalsMessage,
} from '@ronnage/protocol';
import { INVENTORY_COMMANDS } from '@ronnage/sim';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { CharacterRecord } from '../src/characters/types';
import { inventoryRulesOf } from '../src/inventory';
import {
  createMemoryInventoryRepository,
  type MemoryInventoryRepository,
} from '../src/persistence/memory-inventory';
import { TEST_CLASS, testContent, testDeps } from './fixtures';
import {
  counterValue,
  eventually,
  INV_ITEMS,
  joinAs,
  leftWith,
  type Player,
  playerOf,
  type RoomHarness,
  simImplements,
  startRoomServer,
  withInventoryContent,
} from './support-room';

const CONTENT: ContentBundle = withInventoryContent(testContent());
/** Inventory commands of the sim exist (writer W1); before that only the join path is testable. */
const SIM_READY = simImplements(CONTENT, INVENTORY_COMMANDS.equip);

let harness: RoomHarness;
let repository: MemoryInventoryRepository;

function startWith(repo: MemoryInventoryRepository): Promise<RoomHarness> {
  return startRoomServer(({ tokens, characters }) =>
    testDeps({ tokens, characters, content: CONTENT, inventory: repo }),
  );
}

beforeAll(async () => {
  repository = createMemoryInventoryRepository(inventoryRulesOf(CONTENT));
  harness = await startWith(repository);
});
afterEach(async () => {
  repository.setApplyDelayMs(0);
  await harness.colyseus.cleanup();
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Joined = Player & { self: number; character: CharacterRecord; inventory: InventoryMessage };

let names = 0;

/** Joins a fresh (or the given) character and waits for `self`, its state and the `inventory`. */
async function join(
  overrides: Partial<CharacterRecord> = {},
  on: RoomHarness = harness,
): Promise<Joined> {
  names += 1;
  const character = on.characters.add({ name: `Nositel${names}`, ...overrides });
  const player = await joinAs(on, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  const inventory = await player.log.next<InventoryMessage>('inventory');
  await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
  return { ...player, self: entityId, character, inventory };
}

/** The item in a slot of a full inventory message. */
function at(inventory: Pick<InventoryMessage, 'items'>, slot: string) {
  return inventory.items.find((item) => item.slot === slot);
}

/** Sends a message and waits for the next message of `type` (n-th overall). */
async function sendAndWait<T>(
  player: Player,
  message: string,
  payload: unknown,
  type: string,
): Promise<T> {
  const count = player.log.all(type).length + 1;
  player.room.send(message, payload);
  return player.log.next<T>(type, count);
}

const ledgerOf = (characterId: string) =>
  repository.ledger.filter((row) => row.characterId === characterId);

describe('ZoneRoom inventory join', () => {
  it('sends the full inventory after self with the starter kit, granted once', async () => {
    const a = await join();
    expect(a.log.messages.findIndex((m) => m.type === 'inventory')).toBeGreaterThan(
      a.log.messages.findIndex((m) => m.type === 'self'),
    );
    expect(a.inventory).toMatchObject({ revision: 1, bagSlots: 20, currency: 0 });
    expect(a.inventory.items).toHaveLength(4);
    expect(at(a.inventory, 'equip:right_hand')).toMatchObject({ itemId: INV_ITEMS.club, qty: 1 });
    expect(at(a.inventory, 'equip:left_hand')).toMatchObject({ itemId: INV_ITEMS.buckler });
    expect(at(a.inventory, 'bag:0')).toMatchObject({ itemId: INV_ITEMS.draught, qty: 2 });
    expect(at(a.inventory, 'bag:1')).toMatchObject({ itemId: INV_ITEMS.axe, qty: 1 });
    expect(new Set(ledgerOf(a.character.id).map((row) => row.reason))).toEqual(
      new Set(['starter_kit']),
    );

    // Relog: the same instances, no second kit.
    const ledgerRows = ledgerOf(a.character.id).length;
    a.room.connection.close();
    await sleep(300);
    const again = await joinAs(harness, a.character);
    const inventory = await again.log.next<InventoryMessage>('inventory');
    expect(inventory).toEqual(a.inventory);
    expect(ledgerOf(a.character.id)).toHaveLength(ledgerRows);
  });

  it('shows the equipped weapon and off-hand to other players', async () => {
    const a = await join({ x: 30, z: 30 });
    const b = await join({ x: 32, z: 30 });
    await eventually(() =>
      expect(playerOf(b.room, a.self)).toMatchObject({
        weapon: INV_ITEMS.club,
        offhand: INV_ITEMS.buckler,
      }),
    );
  });

  it('refuses the join with 4500 when loading the inventory fails, 4005 when it is gone', async () => {
    const failing = harness.characters.add({ name: 'Smolar' });
    repository.failNext('db_error');
    await expect(joinAs(harness, failing)).rejects.toMatchObject({
      code: ERROR_CODES.server_error.code,
    });
    const gone = harness.characters.add({ name: 'Ztraceny' });
    repository.forgetCharacter(gone.id);
    await expect(joinAs(harness, gone)).rejects.toMatchObject({
      code: ERROR_CODES.character_not_found.code,
    });
  });

  it('sends the current inventory to a connection that takes the character over', async () => {
    const a = await join();
    const closed = leftWith(a.room);
    const b = await joinAs(harness, a.character);
    const inventory = await b.log.next<InventoryMessage>('inventory');
    expect(inventory).toEqual(a.inventory);
    await closed;
    expect(a.log.all('inventory')).toHaveLength(1);
  });
});

describe.skipIf(!SIM_READY)('ZoneRoom inventory actions', () => {
  it('equips through one transaction: delta, ledger, stats and the weapon for others', async () => {
    const a = await join({ x: 40, z: 40 });
    const b = await join({ x: 42, z: 40 });
    const statsBefore = await a.log.next<StatsMessage>('stats');
    const axe = at(a.inventory, 'bag:1')!;
    const club = at(a.inventory, 'equip:right_hand')!;
    const txBefore = await counterValue(harness.deps.metrics.inventoryTx, {
      reason: 'equip',
      result: 'ok',
    });

    const delta = await sendAndWait<InventoryDeltaMessage>(
      a,
      'item_equip',
      { instanceId: axe.instanceId },
      'inventory_delta',
    );
    expect(delta).toEqual({
      revision: 2,
      reason: 'equip',
      upserted: [
        { slot: 'bag:1', instanceId: club.instanceId, itemId: INV_ITEMS.club, qty: 1 },
        { slot: 'equip:right_hand', instanceId: axe.instanceId, itemId: INV_ITEMS.axe, qty: 1 },
      ],
      removed: [],
    });
    expect(repository.snapshotOf(a.character.id)?.revision).toBe(2);
    expect(ledgerOf(a.character.id).filter((row) => row.reason === 'equip').length).toBeGreaterThan(
      0,
    );
    expect(
      await counterValue(harness.deps.metrics.inventoryTx, { reason: 'equip', result: 'ok' }),
    ).toBe(txBefore + 1);

    const stats = await a.log.next<StatsMessage>('stats', 2);
    expect(stats.patk - statsBefore.patk).toBe(6);
    await eventually(() => expect(playerOf(b.room, a.self)?.weapon).toBe(INV_ITEMS.axe));
  });

  it('unequips, moves and destroys with deltas of the changed places only', async () => {
    const a = await join({ x: 50, z: 50 });
    const b = await join({ x: 52, z: 50 });
    const unequip = await sendAndWait<InventoryDeltaMessage>(
      a,
      'item_unequip',
      { slot: 'left_hand', toSlot: 'bag:5' },
      'inventory_delta',
    );
    expect(unequip).toMatchObject({
      revision: 2,
      reason: 'unequip',
      upserted: [{ slot: 'bag:5', itemId: INV_ITEMS.buckler }],
      removed: ['equip:left_hand'],
    });
    await eventually(() => expect(playerOf(b.room, a.self)?.offhand).toBe(''));

    const move = await sendAndWait<InventoryDeltaMessage>(
      a,
      'item_move',
      { from: 'bag:0', to: 'bag:3' },
      'inventory_delta',
    );
    expect(move).toMatchObject({
      revision: 3,
      reason: 'move',
      upserted: [{ slot: 'bag:3', itemId: INV_ITEMS.draught, qty: 2 }],
      removed: ['bag:0'],
    });

    const draught = at(a.inventory, 'bag:0')!;
    const destroy = await sendAndWait<InventoryDeltaMessage>(
      a,
      'item_destroy',
      { instanceId: draught.instanceId },
      'inventory_delta',
    );
    expect(destroy).toEqual({ revision: 4, reason: 'destroy', upserted: [], removed: ['bag:3'] });
    expect(
      repository.snapshotOf(a.character.id)?.items.some((i) => i.itemId === INV_ITEMS.draught),
    ).toBe(false);
  });

  it('uses a draught (vitals) and answers the shared cooldown with whole seconds', async () => {
    const a = await join({ hp: 40 });
    await a.log.next<VitalsMessage>('vitals');
    // Out-of-combat regeneration keeps adding a little HP: compare with the last value seen.
    const hpBefore = a.log.all<VitalsMessage>('vitals').at(-1)!.hp;
    expect(hpBefore).toBeLessThan(50);
    const draught = at(a.inventory, 'bag:0')!;
    const used = await sendAndWait<InventoryDeltaMessage>(
      a,
      'item_use',
      { instanceId: draught.instanceId },
      'inventory_delta',
    );
    expect(used).toMatchObject({
      reason: 'use',
      upserted: [{ slot: 'bag:0', itemId: INV_ITEMS.draught, qty: 1 }],
    });
    await eventually(() =>
      expect(a.log.all<VitalsMessage>('vitals').at(-1)?.hp).toBeGreaterThanOrEqual(hpBefore + 30),
    );

    const rejected = await sendAndWait<InventoryRejectedMessage>(
      a,
      'item_use',
      { instanceId: draught.instanceId },
      'inventory_rejected',
    );
    expect(rejected).toEqual({
      action: 'use',
      reason: 'cooldown',
      i18nKey: 'error.inventory.cooldown',
      params: { seconds: expect.any(Number) as unknown },
    });
    expect(rejected.params?.seconds).toBeGreaterThanOrEqual(9);
    expect(rejected.params?.seconds).toBeLessThanOrEqual(10);
  });

  it('rejects with the item requirements (level, class) and unknown instances', async () => {
    const character = harness.characters.add({ name: 'Ucen' });
    // A custom "starter kit" puts the level-5 blade and the mystic wand into the bag.
    await repository.load(character.id, [
      { op: 'create', itemId: INV_ITEMS.blade, qty: 1, slot: 'bag:0' },
      { op: 'create', itemId: INV_ITEMS.wand, qty: 1, slot: 'bag:1' },
    ]);
    const player = await joinAs(harness, character);
    const inventory = await player.log.next<InventoryMessage>('inventory');
    const before = await counterValue(harness.deps.metrics.inventoryRejected, {
      action: 'equip',
      reason: 'level_too_low',
    });

    expect(
      await sendAndWait<InventoryRejectedMessage>(
        player,
        'item_equip',
        { instanceId: at(inventory, 'bag:0')!.instanceId },
        'inventory_rejected',
      ),
    ).toEqual({
      action: 'equip',
      reason: 'level_too_low',
      i18nKey: 'error.inventory.level_too_low',
      params: { level: 5 },
    });
    expect(
      await counterValue(harness.deps.metrics.inventoryRejected, {
        action: 'equip',
        reason: 'level_too_low',
      }),
    ).toBe(before + 1);
    expect(
      await sendAndWait<InventoryRejectedMessage>(
        player,
        'item_equip',
        { instanceId: at(inventory, 'bag:1')!.instanceId },
        'inventory_rejected',
      ),
    ).toMatchObject({ action: 'equip', reason: 'wrong_class' });
    expect(
      await sendAndWait<InventoryRejectedMessage>(
        player,
        'item_destroy',
        { instanceId: randomUUID() },
        'inventory_rejected',
      ),
    ).toEqual({ action: 'destroy', reason: 'not_found', i18nKey: 'error.inventory.not_found' });
    expect(
      await sendAndWait<InventoryRejectedMessage>(
        player,
        'item_unequip',
        { slot: 'feet' },
        'inventory_rejected',
      ),
    ).toMatchObject({ action: 'unequip', reason: 'not_found' });
    expect(player.log.all('inventory_delta')).toEqual([]);
  });

  it('answers busy while the previous change is still being saved', async () => {
    const a = await join();
    repository.setApplyDelayMs(400);
    a.room.send('item_move', { from: 'bag:0', to: 'bag:7' });
    await sleep(150);
    const busy = await sendAndWait<InventoryRejectedMessage>(
      a,
      'item_move',
      { from: 'bag:1', to: 'bag:8' },
      'inventory_rejected',
    );
    expect(busy).toEqual({ action: 'move', reason: 'busy', i18nKey: 'error.inventory.busy' });
    const delta = await a.log.next<InventoryDeltaMessage>('inventory_delta');
    expect(delta).toMatchObject({ revision: 2, upserted: [{ slot: 'bag:7' }] });
  });

  it('a failed transaction changes nothing and answers failed; the next change works', async () => {
    const a = await join();
    const before = repository.snapshotOf(a.character.id);
    repository.failNext('db_error');
    const failed = await sendAndWait<InventoryRejectedMessage>(
      a,
      'item_move',
      { from: 'bag:0', to: 'bag:4' },
      'inventory_rejected',
    );
    expect(failed).toEqual({ action: 'move', reason: 'failed', i18nKey: 'error.inventory.failed' });
    expect(repository.snapshotOf(a.character.id)).toEqual(before);
    expect(a.log.all('inventory_delta')).toEqual([]);

    const delta = await sendAndWait<InventoryDeltaMessage>(
      a,
      'item_move',
      { from: 'bag:0', to: 'bag:4' },
      'inventory_delta',
    );
    expect(delta).toMatchObject({ revision: 2, removed: ['bag:0'] });
  });

  it('a revision conflict resyncs the client with a full inventory from the DB', async () => {
    const a = await join();
    // Another writer changed the character behind the room's back (the DB is the truth).
    const outside = await repository.apply({
      characterId: a.character.id,
      reason: 'gm_grant',
      expectedRevision: a.inventory.revision,
      ops: [{ op: 'currency', delta: 7 }],
    });
    expect(outside.ok).toBe(true);

    const failed = await sendAndWait<InventoryRejectedMessage>(
      a,
      'item_move',
      { from: 'bag:0', to: 'bag:6' },
      'inventory_rejected',
    );
    expect(failed).toMatchObject({ action: 'move', reason: 'failed' });
    const resync = await a.log.next<InventoryMessage>('inventory', 2);
    expect(resync).toMatchObject({ revision: a.inventory.revision + 1, currency: 7 });

    const delta = await sendAndWait<InventoryDeltaMessage>(
      a,
      'item_move',
      { from: 'bag:0', to: 'bag:6' },
      'inventory_delta',
    );
    expect(delta).toMatchObject({ revision: a.inventory.revision + 2, removed: ['bag:0'] });
  });

  it('a rejoin right after leaving resyncs a change the old session still had queued', async () => {
    const a = await join();
    const moved = at(a.inventory, 'bag:0')!;
    repository.setApplyDelayMs(300);
    // Leave in the same tick as the move: the join may load the DB before the move committed.
    a.room.send('item_move', { from: 'bag:0', to: 'bag:7' });
    await a.room.leave(true);
    const b = await joinAs(harness, a.character);
    await eventually(() => {
      const latest = b.log.all<InventoryMessage>('inventory').at(-1);
      expect(latest?.revision).toBe(a.inventory.revision + 1);
      expect(latest && at(latest, 'bag:7')?.instanceId).toBe(moved.instanceId);
      expect(latest && at(latest, 'bag:0')).toBeUndefined();
    });
    expect(repository.snapshotOf(a.character.id)?.revision).toBe(a.inventory.revision + 1);
  });

  it('a rejoin after leaving shows an unequip the old session still had queued', async () => {
    const a = await join();
    const observer = await join({ x: 52, z: 50 });
    repository.setApplyDelayMs(300);
    a.room.send('item_unequip', { slot: 'left_hand', toSlot: 'bag:5' });
    await a.room.leave(true);
    const b = await joinAs(harness, a.character);
    const { entityId } = await b.log.next<SelfMessage>('self');
    await eventually(() => {
      const latest = b.log.all<InventoryMessage>('inventory').at(-1);
      expect(latest && at(latest, 'equip:left_hand')).toBeUndefined();
      expect(latest && at(latest, 'bag:5')?.itemId).toBe(INV_ITEMS.buckler);
      expect(playerOf(observer.room, entityId)?.offhand).toBe('');
    });
  });

  it('room disposal waits for an in-flight transaction (drain)', async () => {
    const a = await join();
    repository.setApplyDelayMs(800);
    a.room.send('item_move', { from: 'bag:0', to: 'bag:9' });
    await sleep(200);
    expect(repository.snapshotOf(a.character.id)?.revision).toBe(a.inventory.revision);
    await harness.colyseus.cleanup();
    const stored = repository.snapshotOf(a.character.id);
    expect(stored?.revision).toBe(a.inventory.revision + 1);
    expect(stored?.items.find((item) => item.slot === 'bag:9')?.itemId).toBe(INV_ITEMS.draught);
  });

  it('keeps the inventory across relog and a room restart with the same repository', async () => {
    const a = await join();
    const axe = at(a.inventory, 'bag:1')!;
    await sendAndWait(a, 'item_equip', { instanceId: axe.instanceId }, 'inventory_delta');
    const expected = repository.snapshotOf(a.character.id)!;
    await harness.colyseus.cleanup();
    await harness.colyseus.shutdown();

    harness = await startWith(repository);
    const restarted = await join({ ...a.character });
    expect(restarted.inventory).toMatchObject({
      revision: expected.revision,
      currency: expected.currency,
    });
    expect(at(restarted.inventory, 'equip:right_hand')).toMatchObject({
      instanceId: axe.instanceId,
      itemId: INV_ITEMS.axe,
    });
    expect(restarted.inventory.items).toHaveLength(expected.items.length);
  });
});

describe('ZoneRoom inventory constants', () => {
  it('the test class has an inventory starter kit', () => {
    expect(CONTENT.classes[TEST_CLASS.id]?.starting_items).toContain(INV_ITEMS.club);
  });
});
