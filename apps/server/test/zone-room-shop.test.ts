/**
 * M6 dialogue and trades over a real connection (docs/milestones/M6.md §9.3, §10, §15): the whole
 * path message → sim → one InventoryService transaction → commit → messages, one answer per refused
 * trade, exactly-once over double clicks, a pulled plug, a quick rejoin and a killed server, and the
 * end of a conversation on reconnection, takeover and maintenance. In-memory InventoryService; the
 * same guarantees of the PostgreSQL one are in inventory-repository-cases.ts.
 */
import { randomUUID } from 'node:crypto';
import type { ContentBundle } from '@ronnage/content-schema';
import {
  type InventoryDeltaMessage,
  type InventoryMessage,
  type NpcClosedMessage,
  type NpcDialogueMessage,
  type NpcRejectedMessage,
  type PathMessage,
  type SelfMessage,
  type ShopBuybackListMessage,
  type ShopOpenMessage,
  type ShopRejectedMessage,
} from '@ronnage/protocol';
import { ledgerTotals, snapshotTotals, totalsEqual } from '@ronnage/shared';
import { NpcSession, type Simulation } from '@ronnage/sim';
import { TEST_KEEPER_ID, TEST_SHOP_ID, TEST_TRADER_ID, withTestPeople } from '@ronnage/sim/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { CharacterRecord } from '../src/characters/types';
import { inventoryRulesOf } from '../src/inventory';
import type { InventoryRepository } from '../src/inventory/types';
import {
  createMemoryInventoryRepository,
  type MemoryInventoryRepository,
} from '../src/persistence/memory-inventory';
import type { ZoneRoom } from '../src/rooms/ZoneRoom';
import { TEST_ZONE, testContent, testDeps } from './fixtures';
import {
  counterValue,
  eventually,
  FakeMaintenanceMonitor,
  joinAs,
  type Player,
  playerOf,
  type RoomHarness,
  startRoomServer,
} from './support-room';

const NPC = TEST_TRADER_ID;
const PELT = 'item.trade_pelt'; // sells for 6
const DRAUGHT = 'item.trade_draught'; // costs 46, sells for 10
const CAP = 'item.trade_cap'; // costs 29, sells for 5

const BASE = withTestPeople(testContent(), TEST_ZONE.id);
/** 40 bag places, so a sale can have the full 40 lines. */
const CONTENT: ContentBundle = {
  ...BASE,
  balance: { ...BASE.balance, inventory: { ...BASE.balance.inventory, slots: 40 } },
};

const newRepository = () => createMemoryInventoryRepository(inventoryRulesOf(CONTENT));

let harness: RoomHarness;
let monitor: FakeMaintenanceMonitor;
let repository: MemoryInventoryRepository;

function start(
  inventory: InventoryRepository,
  maintenance = new FakeMaintenanceMonitor(),
  maintenanceDrainTimeoutS = 5,
): Promise<RoomHarness> {
  return startRoomServer(({ tokens, characters }) =>
    testDeps({
      tokens,
      characters,
      content: CONTENT,
      inventory,
      maintenance,
      maintenanceDrainTimeoutS,
      reconnectWindowS: 5,
    }),
  );
}

beforeAll(async () => {
  monitor = new FakeMaintenanceMonitor();
  repository = newRepository();
  harness = await start(repository, monitor);
});
afterEach(async () => {
  monitor.set(null);
  repository.setApplyDelayMs(0);
  await harness.colyseus.cleanup();
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Trader = Player & { self: number; character: CharacterRecord; inventory: InventoryMessage };

/** `n` pelts per stack, one stack per entry. */
interface Purse {
  gold?: number;
  pelts?: readonly number[];
}

let names = 0;

/** A character 2 m from the trader (in talk range) holding `purse`. */
async function newTrader(
  purse: Purse = {},
  at: { x: number; z: number } = { x: 56, z: 50 },
): Promise<CharacterRecord> {
  names += 1;
  const character = harness.characters.add({ name: `Kupec${names}`, ...at });
  const granted = await repository.apply({
    characterId: character.id,
    reason: 'gm_grant',
    expectedRevision: 0,
    ops: [
      ...(purse.pelts ?? []).map((qty, n) => ({
        op: 'create' as const,
        itemId: PELT,
        qty,
        slot: `bag:${n}` as const,
      })),
      { op: 'currency' as const, delta: purse.gold ?? 1 },
    ],
  });
  if (!granted.ok) throw new Error(`grant failed: ${granted.reason}`);
  return character;
}

async function enter(character: CharacterRecord): Promise<Trader> {
  const player = await joinAs(harness, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  const inventory = await player.log.next<InventoryMessage>('inventory');
  await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
  return { ...player, self: entityId, character, inventory };
}

/** Sends a message and waits for the next message of `type` after it. */
async function ask<T>(
  player: Player,
  message: string,
  payload: unknown,
  type: string,
  timeout?: number,
): Promise<T> {
  const count = player.log.all(type).length + 1;
  player.room.send(message, payload);
  return player.log.next<T>(type, count, timeout);
}

/** Opens the dialogue and the shop. */
async function openShop(player: Player): Promise<ShopOpenMessage> {
  const { node } = await ask<NpcDialogueMessage>(
    player,
    'npc_interact',
    { npcId: NPC, seq: 1 },
    'npc_dialogue',
  );
  return ask(player, 'npc_choose', { npcId: NPC, node, option: 'shop' }, 'shop_open');
}

const stack = (inventory: Pick<InventoryMessage, 'items'>, itemId: string) => {
  const item = inventory.items.find((entry) => entry.itemId === itemId);
  if (!item) throw new Error(`no ${itemId}`);
  return item;
};

/** Ledger sums = what the repository holds (`inventory verify`). */
function expectVerified(characterId: string, from: MemoryInventoryRepository = repository): void {
  const rows = from.ledger.filter((row) => row.characterId === characterId);
  const held = from.snapshotOf(characterId);
  expect(held && totalsEqual(ledgerTotals(rows), snapshotTotals(held))).toBe(true);
}

const typesSince = (player: Player, index: number) =>
  player.log.messages.slice(index).map((m) => m.type);

const simOf = (player: Player): Simulation =>
  (
    harness.colyseus.getRoomById<ZoneRoom>(player.room.roomId) as unknown as {
      sim: Simulation;
    }
  ).sim;

describe('ZoneRoom dialogue', () => {
  it('opens within talk range, follows the options and ends', async () => {
    const a = await enter(await newTrader());
    const first = await ask<NpcDialogueMessage>(
      a,
      'npc_interact',
      { npcId: NPC, seq: 1 },
      'npc_dialogue',
    );
    expect(first).toEqual({
      npcId: NPC,
      node: 'first',
      textKey: 'npc_text.test.first',
      options: [
        { id: 'shop', kind: 'shop', textKey: 'npc_text.test.shop' },
        { id: 'news', kind: 'goto', textKey: 'npc_text.test.q_news' },
        { id: 'bye', kind: 'end', textKey: 'npc_text.test.bye' },
      ],
    });
    const choose = (node: string, option: string) => ({ npcId: NPC, node, option });
    expect(
      await ask<NpcDialogueMessage>(a, 'npc_choose', choose('first', 'news'), 'npc_dialogue'),
    ).toMatchObject({ node: 'news' });
    // The old node is stale, `secret` needs level 5: both invalid, the conversation goes on.
    for (const stale of [choose('first', 'news'), choose('news', 'secret')]) {
      expect(await ask<NpcRejectedMessage>(a, 'npc_choose', stale, 'npc_rejected')).toEqual({
        npcId: NPC,
        reason: 'invalid',
        i18nKey: 'error.invalid_message',
      });
    }
    expect(
      await ask<NpcClosedMessage>(a, 'npc_choose', choose('news', 'bye'), 'npc_closed'),
    ).toEqual({ npcId: NPC, reason: 'ended' });
    // The second visit in this room starts elsewhere; `npc_close` ends it.
    expect(
      await ask<NpcDialogueMessage>(a, 'npc_interact', { npcId: NPC, seq: 2 }, 'npc_dialogue'),
    ).toMatchObject({ node: 'again' });
    expect(await ask<NpcClosedMessage>(a, 'npc_close', {}, 'npc_closed')).toEqual({
      npcId: NPC,
      reason: 'ended',
    });
    const { dialogues } = harness.deps.metrics.npc;
    expect(await counterValue(dialogues, { npc: NPC })).toBeGreaterThanOrEqual(2);
  });

  it('walks to a distant NPC first; refuses one out of reach or unknown with its seq', async () => {
    const a = await enter(await newTrader({}, { x: 50, z: 50 }));
    a.room.send('npc_interact', { npcId: NPC, seq: 7 });
    expect(await a.log.next<PathMessage>('path')).toMatchObject({ seq: 7 });
    expect(a.log.all('npc_dialogue')).toHaveLength(0);
    expect(await a.log.next<NpcDialogueMessage>('npc_dialogue', 1, 6000)).toMatchObject({
      npcId: NPC,
    });

    const far = await enter(await newTrader({}, { x: 5, z: 5 }));
    expect(
      await ask<NpcRejectedMessage>(far, 'npc_interact', { npcId: NPC, seq: 8 }, 'npc_rejected'),
    ).toEqual({ npcId: NPC, reason: 'too_far', i18nKey: 'error.npc.too_far', seq: 8 });
    expect(
      await ask<NpcRejectedMessage>(
        far,
        'npc_interact',
        { npcId: 'npc.nobody', seq: 9 },
        'npc_rejected',
      ),
    ).toMatchObject({ reason: 'not_found', seq: 9 });
  });

  it('walking away closes the trade with left', async () => {
    const a = await enter(await newTrader({ gold: 100 }));
    await openShop(a);
    a.room.send('move_to', { x: 30, z: 50, seq: 20 });
    expect(await a.log.next<NpcClosedMessage>('npc_closed', 1, 6000)).toEqual({
      npcId: NPC,
      reason: 'left',
    });
    expect(
      await ask<ShopRejectedMessage>(
        a,
        'shop_buy',
        { npcId: NPC, itemId: CAP, qty: 1, total: 29 },
        'shop_rejected',
      ),
    ).toMatchObject({ action: 'buy', reason: 'no_session', i18nKey: 'error.shop.no_session' });
  });
});

describe('ZoneRoom trades', () => {
  it('buys, sells and buys back: one transaction each, deltas before the list, ledger clean', async () => {
    const a = await enter(await newTrader({ gold: 100, pelts: [5] }));
    const { id } = a.character;
    expect(await openShop(a)).toEqual({
      npcId: NPC,
      shopId: TEST_SHOP_ID,
      nameKey: `${TEST_SHOP_ID}.name`,
      offers: [
        { itemId: DRAUGHT, price: 46 },
        { itemId: 'item.trade_mace', price: 552 },
        { itemId: CAP, price: 29 },
      ],
      buyback: [],
    });

    // A wrong total: refused, then the prices again; nothing written.
    const buy = { npcId: NPC, itemId: DRAUGHT, qty: 2, total: 92 };
    const mark = a.log.messages.length;
    a.room.send('shop_buy', { ...buy, total: 91 });
    await a.log.next('shop_open', 2);
    expect(typesSince(a, mark).filter((t) => String(t).startsWith('shop_'))).toEqual([
      'shop_rejected',
      'shop_open',
    ]);
    expect(a.log.all<ShopRejectedMessage>('shop_rejected').at(-1)?.reason).toBe('price_changed');
    expect(repository.snapshotOf(id)?.revision).toBe(1);

    const bought = await ask<InventoryDeltaMessage>(a, 'shop_buy', buy, 'inventory_delta');
    expect(bought).toMatchObject({
      revision: 2,
      reason: 'shop_buy',
      currency: 8,
      gained: [{ itemId: DRAUGHT, qty: 2 }],
    });
    expect(await ask<ShopRejectedMessage>(a, 'shop_buy', buy, 'shop_rejected')).toEqual({
      action: 'buy',
      reason: 'not_enough_gold',
      i18nKey: 'error.shop.not_enough_gold',
      params: { missing: 84 },
    });

    const pelts = stack(a.inventory, PELT);
    const sellMark = a.log.messages.length;
    const list = await ask<ShopBuybackListMessage>(
      a,
      'shop_sell',
      { npcId: NPC, lines: [{ instanceId: pelts.instanceId, qty: 3 }], total: 18 },
      'shop_buyback_list',
    );
    expect(typesSince(a, sellMark).filter((t) => t !== 'vitals')).toEqual([
      'inventory_delta',
      'shop_buyback_list',
    ]);
    expect(a.log.all<InventoryDeltaMessage>('inventory_delta').at(-1)).toMatchObject({
      revision: 3,
      reason: 'shop_sell',
      currency: 26,
    });
    expect(list).toMatchObject({ npcId: NPC, entries: [{ itemId: PELT, qty: 3, price: 18 }] });

    const entryId = list.entries[0]!.entryId;
    const back = await ask<InventoryDeltaMessage>(
      a,
      'shop_buyback',
      { npcId: NPC, entryId },
      'inventory_delta',
    );
    expect(back).toMatchObject({ revision: 4, reason: 'shop_buyback', currency: 8 });
    expect(await a.log.next<ShopBuybackListMessage>('shop_buyback_list', 2)).toEqual({
      npcId: NPC,
      entries: [],
    });
    expect(
      await ask<ShopRejectedMessage>(a, 'shop_buyback', { npcId: NPC, entryId }, 'shop_rejected'),
    ).toMatchObject({ action: 'buyback', reason: 'buyback_gone' });

    const rows = repository.ledger.filter((r) => r.characterId === id && r.reason !== 'gm_grant');
    expect(new Set(rows.map((r) => r.reason))).toEqual(
      new Set(['shop_buy', 'shop_sell', 'shop_buyback']),
    );
    expect(new Set(rows.map((r) => r.txId)).size).toBe(3);
    expect(rows.every((r) => r.sourceRef === NPC)).toBe(true);
    expectVerified(id);
    expect([...repository.lootKeys].filter((key) => key.endsWith(`:${entryId}`))).toHaveLength(1);

    const { trades, items } = harness.deps.metrics.npc;
    for (const [action, result] of [
      ['buy', 'ok'],
      ['buy', 'price_changed'],
      ['sell', 'ok'],
      ['buyback', 'ok'],
      ['buyback', 'buyback_gone'],
    ] as const) {
      const labels = { shop: TEST_SHOP_ID, action, result };
      expect(await counterValue(trades, labels), `${action} ${result}`).toBeGreaterThan(0);
    }
    expect(await counterValue(items, { action: 'sell', type: 'material' })).toBeGreaterThan(0);
  });

  it('a double click sells and buys back once, each refused request answered once', async () => {
    const a = await enter(await newTrader({ gold: 100, pelts: [2] }));
    const { id } = a.character;
    await openShop(a);
    repository.setApplyDelayMs(120);
    const sell = {
      npcId: NPC,
      lines: [{ instanceId: stack(a.inventory, PELT).instanceId, qty: 2 }],
      total: 12,
    };
    a.room.send('shop_sell', sell);
    a.room.send('shop_sell', sell);
    const { entries } = await a.log.next<ShopBuybackListMessage>('shop_buyback_list');
    expect(entries).toHaveLength(1);
    expect(a.log.all<ShopRejectedMessage>('shop_rejected').map((m) => m.reason)).toEqual(['busy']);

    const take = { npcId: NPC, entryId: entries[0]!.entryId };
    a.room.send('shop_buyback', take);
    a.room.send('shop_buyback', take);
    await a.log.next('shop_buyback_list', 2);
    await sleep(300);
    expect(a.log.all<ShopRejectedMessage>('shop_rejected')).toHaveLength(2);
    expect(a.log.all('inventory_delta')).toHaveLength(2);
    expect(a.log.all('inventory_rejected')).toHaveLength(0);
    expect(repository.snapshotOf(id)).toMatchObject({ revision: 3, currency: 100 });
    expectVerified(id);
  });

  it('sells 40 lines in one message of the size the transport allows', async () => {
    const a = await enter(await newTrader({ pelts: Array.from({ length: 40 }, () => 2) }));
    await openShop(a);
    const lines = a.inventory.items.map(({ instanceId, qty }) => ({ instanceId, qty }));
    expect(lines).toHaveLength(40);
    const delta = await ask<InventoryDeltaMessage>(
      a,
      'shop_sell',
      { npcId: NPC, lines, total: 480 },
      'inventory_delta',
    );
    expect(delta).toMatchObject({ reason: 'shop_sell', currency: 481, upserted: [] });
    expect(delta.removed).toHaveLength(40);
    // Only the newest ten can be taken back.
    expect((await a.log.next<ShopBuybackListMessage>('shop_buyback_list')).entries).toHaveLength(
      10,
    );
    expectVerified(a.character.id);
  });

  it('a failed transaction answers once with failed and changes nothing', async () => {
    const a = await enter(await newTrader({ gold: 100 }));
    await openShop(a);
    repository.failNext('db_error');
    expect(
      await ask<ShopRejectedMessage>(
        a,
        'shop_buy',
        { npcId: NPC, itemId: CAP, qty: 1, total: 29 },
        'shop_rejected',
      ),
    ).toEqual({ action: 'buy', reason: 'failed', i18nKey: 'error.inventory.failed' });
    await sleep(200);
    expect(a.log.all('shop_rejected')).toHaveLength(1);
    expect(a.log.all('inventory_rejected')).toHaveLength(0);
    expect(repository.snapshotOf(a.character.id)).toMatchObject({ revision: 1, currency: 100 });
  });

  it('a refusal of a deferred shop command in inventory.intent_rejected is no second answer', async () => {
    const a = await enter(await newTrader());
    simOf(a).bus.emit('inventory.intent_rejected', {
      entity: a.self,
      type: 'shop.buy',
      payload: { npcId: NPC, itemId: CAP, qty: 1, total: 29 },
      reason: 'not_enough_gold',
    });
    await sleep(200);
    expect(a.log.all('inventory_rejected')).toHaveLength(0);
    expect(a.log.all('shop_rejected')).toHaveLength(0);
  });

  it('never trades with a person without a shop', async () => {
    const a = await enter(await newTrader({ gold: 100 }, { x: 50, z: 60 }));
    await ask(a, 'npc_interact', { npcId: TEST_KEEPER_ID, seq: 1 }, 'npc_dialogue');
    expect(
      await ask<ShopRejectedMessage>(
        a,
        'shop_buy',
        { npcId: TEST_KEEPER_ID, itemId: CAP, qty: 1, total: 29 },
        'shop_rejected',
      ),
    ).toMatchObject({ reason: 'no_session' });
  });
});

describe('ZoneRoom trades over a lost connection', () => {
  it.each([
    ['at once (the sale is still being saved)', 0],
    ['after the commit', 600],
  ])('sell, leave, come back %s: the entry is there and works once', async (_name, pauseMs) => {
    const a = await enter(await newTrader({ gold: 50, pelts: [4] }));
    const { id } = a.character;
    await openShop(a);
    repository.setApplyDelayMs(250);
    a.room.send('shop_sell', {
      npcId: NPC,
      lines: [{ instanceId: stack(a.inventory, PELT).instanceId, qty: 4 }],
      total: 24,
    });
    // The sale reached the sim (its transaction runs), then the player is gone.
    await sleep(150);
    expect(repository.snapshotOf(id)?.revision).toBe(1);
    await a.room.leave(true);
    await sleep(pauseMs);
    const b = await enter(a.character);
    await eventually(() =>
      expect(repository.snapshotOf(id)).toMatchObject({ revision: 2, currency: 74 }),
    );
    repository.setApplyDelayMs(0);
    // Whatever the join loaded, the client ends up with what the DB holds.
    await eventually(() => {
      const last = b.log.all<InventoryMessage>('inventory').at(-1);
      expect(last).toMatchObject({ revision: 2, currency: 74, items: [] });
    });

    let open = await openShop(b);
    await eventually(async () => {
      if (open.buyback.length === 0) open = await openShop(b);
      expect(open.buyback).toMatchObject([{ itemId: PELT, qty: 4, price: 24 }]);
    });
    const take = { npcId: NPC, entryId: open.buyback[0]!.entryId };
    expect(
      await ask<InventoryDeltaMessage>(b, 'shop_buyback', take, 'inventory_delta'),
    ).toMatchObject({ reason: 'shop_buyback', currency: 50 });
    expect(await ask<ShopRejectedMessage>(b, 'shop_buyback', take, 'shop_rejected')).toMatchObject({
      reason: 'buyback_gone',
    });
    expectVerified(id);
  });

  it('a reconnection ends the conversation on the server too', async () => {
    const a = await enter(await newTrader({ gold: 100 }));
    await openShop(a);
    a.room.reconnection.enabled = true;
    a.room.reconnection.minUptime = 0;
    const reconnected = new Promise<void>((resolve) => a.room.onReconnect(() => resolve()));
    void a.room.leave(false);
    await reconnected;
    a.room.reconnection.enabled = false;
    expect(await a.log.next<NpcClosedMessage>('npc_closed')).toEqual({
      npcId: NPC,
      reason: 'cancelled',
    });
    expect(
      await ask<ShopRejectedMessage>(
        a,
        'shop_buy',
        { npcId: NPC, itemId: CAP, qty: 1, total: 29 },
        'shop_rejected',
      ),
    ).toMatchObject({ reason: 'no_session' });
  });

  it('a takeover ends the conversation; the new connection can talk at once', async () => {
    const a = await enter(await newTrader({ gold: 100 }));
    await openShop(a);
    const b = await joinAs(harness, a.character);
    await b.log.next('self');
    const again = await ask<NpcDialogueMessage>(
      b,
      'npc_interact',
      { npcId: NPC, seq: 1 },
      'npc_dialogue',
    );
    expect(again.node).toBe('again');
    expect(b.log.all<NpcClosedMessage>('npc_closed')).toEqual([
      { npcId: NPC, reason: 'cancelled' },
    ]);
    // The new conversation has no open shop until the option is chosen again.
    expect(
      await ask<ShopRejectedMessage>(
        b,
        'shop_buy',
        { npcId: NPC, itemId: CAP, qty: 1, total: 29 },
        'shop_rejected',
      ),
    ).toMatchObject({ reason: 'no_session' });
  });

  it('a maintenance drain ends the conversation and saves the running trade', async () => {
    const a = await enter(await newTrader({ gold: 100 }));
    await openShop(a);
    repository.setApplyDelayMs(400);
    a.room.send('shop_buy', { npcId: NPC, itemId: CAP, qty: 1, total: 29 });
    await sleep(150);
    monitor.open(Date.now());
    expect(await a.log.next('error', 1, 6000)).toMatchObject({ code: 4010 });
    // The entity left with the drain; the client closes its windows with the maintenance screen.
    expect(simOf(a).world.query(NpcSession)).toEqual([]);
    expect(repository.snapshotOf(a.character.id)).toMatchObject({ revision: 2, currency: 71 });
    expectVerified(a.character.id);
  });
});

describe('ids of the wire', () => {
  it('an invented entry id or instance never reaches the DB', async () => {
    const a = await enter(await newTrader({ gold: 100 }));
    await openShop(a);
    expect(
      await ask<ShopRejectedMessage>(
        a,
        'shop_buyback',
        { npcId: NPC, entryId: '999999-0' },
        'shop_rejected',
      ),
    ).toMatchObject({ reason: 'buyback_gone' });
    expect(
      await ask<ShopRejectedMessage>(
        a,
        'shop_sell',
        { npcId: NPC, lines: [{ instanceId: randomUUID(), qty: 1 }], total: 6 },
        'shop_rejected',
      ),
    ).toMatchObject({ reason: 'not_found' });
    expect(repository.snapshotOf(a.character.id)?.revision).toBe(1);
  });
});

describe('a server killed between commit and answer', () => {
  it('keeps item and money; the next server neither repeats nor loses the trade', async () => {
    const stored = newRepository();
    // Commits, but the answer never reaches the room: what a kill -9 at that moment leaves behind.
    const dying: InventoryRepository = {
      load: (id, kit) => stored.load(id, kit),
      apply: async (input) => {
        await stored.apply(input);
        return new Promise(() => {});
      },
    };
    // One matchmaker per process: the servers run one after the other.
    await harness.colyseus.shutdown();
    harness = await start(dying, undefined, 1);
    const character = harness.characters.add({ name: 'Zustal', x: 56, z: 50 });
    const granted = await stored.apply({
      characterId: character.id,
      reason: 'gm_grant',
      expectedRevision: 0,
      ops: [
        { op: 'create', itemId: PELT, qty: 5, slot: 'bag:0' },
        { op: 'currency', delta: 10 },
      ],
    });
    expect(granted.ok).toBe(true);
    const a = await enter(character);
    await openShop(a);
    const sale = {
      npcId: NPC,
      lines: [{ instanceId: stack(a.inventory, PELT).instanceId, qty: 5 }],
      total: 30,
    };
    a.room.send('shop_sell', sale);
    await eventually(() => expect(stored.snapshotOf(character.id)?.revision).toBe(2));
    // Nothing is told to the player before the answer.
    await sleep(200);
    expect(a.log.all('inventory_delta')).toHaveLength(0);
    expect(a.log.all('shop_buyback_list')).toHaveLength(0);

    await harness.colyseus.shutdown();
    harness = await start(stored);
    harness.characters.add({ ...character });
    const b = await enter(character);
    expect(b.inventory).toMatchObject({ revision: 2, currency: 40, items: [] });
    expect((await openShop(b)).buyback).toEqual([]);
    expect(await ask<ShopRejectedMessage>(b, 'shop_sell', sale, 'shop_rejected')).toMatchObject({
      reason: 'not_found',
    });
    expectVerified(character.id, stored);
  }, 20_000);
});
