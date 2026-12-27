/**
 * Scenarios of `shop` (docs/milestones/M6.md §9.2, §9.3, §15). Given seed 42, the trade fixture (the
 * trader sells a draught for 46, a mace for 552 and a cap for 29; pays 10, 96, 5 and 6 for a pelt),
 * when a character trades, then money and goods change only by a committed mutation. Never the real
 * game content.
 */
import type { InventorySnapshot } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import type { Command, EntityId } from '../../core';
import { contextOf, runTicks, TEST_SHOP_ID, TEST_TRADER_ID } from '../../testing';
import { eventsOf, testInventory } from '../../testing/inventory-fixture';
import {
  openTrade,
  placeDrop,
  tradeWorld,
  type TradeWorld,
  type TradeWorldOptions,
} from '../../testing/trade-fixture';
import { INVENTORY_COMMANDS, inventoryOf, inventorySnapshotOf } from '../inventory';
import { NPC_COMMANDS } from '../npc';
import { Position } from '../spatial';
import { applyDamage } from '../vitals';
import { buybackOf, SHOP_COMMANDS, shopOffersOf } from './index';

const AT = { x: 57, z: 50 };
const npcId = TEST_TRADER_ID;
const DRAUGHT = 'item.trade_draught';
const MACE = 'item.trade_mace';
const CAP = 'item.trade_cap';
const PELT = 'item.trade_pelt';

/** A character with an open trade. */
function trading(
  inventory: InventorySnapshot,
  options: TradeWorldOptions = {},
): { world: TradeWorld; player: EntityId } {
  const world = tradeWorld(options);
  const player = world.spawn('char-a', AT, { inventory });
  openTrade(world, player);
  return { world, player };
}

const buy = (world: TradeWorld, player: EntityId, itemId: string, qty: number, total: number) =>
  world.run(SHOP_COMMANDS.buy, player, { npcId, itemId, qty, total });
const sell = (world: TradeWorld, player: EntityId, lines: Array<[string, number]>, total: number) =>
  world.run(SHOP_COMMANDS.sell, player, {
    npcId,
    lines: lines.map(([instanceId, qty]) => ({ instanceId, qty })),
    total,
  });
const buyback = (world: TradeWorld, player: EntityId, entryId: string) =>
  world.run(SHOP_COMMANDS.buyback, player, { npcId, entryId });

const rejected = (world: TradeWorld) => eventsOf(world.log, 'shop.rejected');
const reasons = (world: TradeWorld) => rejected(world).map((event) => event.reason);
const money = (world: TradeWorld, player: EntityId) =>
  inventoryOf(world.sim.world, player)?.currency;
/** `[slot, itemId, qty]` rows of the bag. */
const bag = (world: TradeWorld, player: EntityId) =>
  inventorySnapshotOf(world.sim.world, player)?.items.map((i) => [i.slot, i.itemId, i.qty]);
/** Every item and coin of the fake DB is explained by its ledger. */
function expectBalanced(world: TradeWorld, characterId = 'char-a'): void {
  const snapshot = world.db.snapshotOf(characterId);
  const rows = world.db.ledgerOf(characterId);
  const held = new Map<string, number>();
  for (const row of rows) {
    if (row.itemId) held.set(row.itemId, (held.get(row.itemId) ?? 0) + row.qtyDelta);
  }
  for (const item of snapshot?.items ?? []) {
    held.set(item.itemId, (held.get(item.itemId) ?? 0) - item.qty);
  }
  expect([...held.values()].filter((qty) => qty !== 0)).toEqual([]);
  expect(rows.reduce((sum, row) => sum + row.currencyDelta, 0)).toBe(snapshot?.currency);
}

describe('shop.buy', () => {
  it('changes nothing before the commit, then money, goods and ledger together', () => {
    const { world, player } = trading(testInventory([['bag:0', DRAUGHT, 3]], 200), {
      delayTicks: 2,
    });
    expect(buy(world, player, DRAUGHT, 2, 92)).toEqual({ ok: true });
    expect(money(world, player)).toBe(200);
    runTicks(world.sim, 3);
    expect(money(world, player)).toBe(108);
    // Merged into the existing stack.
    expect(bag(world, player)).toEqual([['bag:0', DRAUGHT, 5]]);
    expect(eventsOf(world.log, 'inventory.committed').at(-1)?.mutation).toMatchObject({
      reason: 'shop_buy',
      sourceRef: npcId,
      gained: [{ itemId: DRAUGHT, qty: 2 }],
      shop: { kind: 'buy', shopId: TEST_SHOP_ID },
    });
    expect(world.db.ledgerOf('char-a').slice(-2)).toMatchObject([
      { op: 'qty', qtyDelta: 2, reason: 'shop_buy', sourceRef: npcId },
      { op: 'currency', currencyDelta: -92, reason: 'shop_buy', sourceRef: npcId },
    ]);
    expectBalanced(world);
    expect(buybackOf(world.sim.world, 'char-a')).toEqual([]);
    expect(rejected(world)).toEqual([]);
  });

  it('sells gear of a higher level, one piece at a time', () => {
    const { world, player } = trading(testInventory([], 552));
    expect(buy(world, player, MACE, 2, 1104)).toEqual({ ok: false, reason: 'invalid' });
    expect(buy(world, player, MACE, 1, 552)).toEqual({ ok: true });
    world.sim.step();
    expect(bag(world, player)).toEqual([['bag:0', MACE, 1]]);
    expect(money(world, player)).toBe(0);
  });

  it('refuses in order: stock, pieces, price, money, room', () => {
    const { world, player } = trading(testInventory([['bag:0', PELT, 1]], 100), { bagSlots: 1 });
    expect(buy(world, player, PELT, 1, 7).ok).toBe(false);
    expect(buy(world, player, 'constructor', 1, 7).ok).toBe(false);
    expect(buy(world, player, DRAUGHT, 100, 1).ok).toBe(false);
    expect(buy(world, player, DRAUGHT, 3, 137).ok).toBe(false);
    expect(buy(world, player, DRAUGHT, 3, 138).ok).toBe(false);
    expect(buy(world, player, DRAUGHT, 1, 46).ok).toBe(false);
    expect(reasons(world)).toEqual([
      'not_in_stock',
      'not_in_stock',
      'invalid',
      'price_changed',
      'not_enough_gold',
      'bag_full',
    ]);
    expect(rejected(world)[4]).toEqual({
      entity: player,
      action: 'buy',
      npcId,
      reason: 'not_enough_gold',
      missing: 38,
    });
    expect(world.db.stats.requested).toBe(0);
  });
});

describe('shop.sell', () => {
  it('takes whole and partial stacks in one transaction', () => {
    const { world, player } = trading(
      testInventory(
        [
          ['bag:0', PELT, 5],
          ['bag:1', MACE],
          ['bag:2', DRAUGHT, 4],
        ],
        7,
      ),
    );
    expect(
      sell(
        world,
        player,
        [
          ['inst-1', 5],
          ['inst-2', 1],
          ['inst-3', 1],
        ],
        136,
      ),
    ).toEqual({ ok: true });
    world.sim.step();
    expect(money(world, player)).toBe(143);
    expect(bag(world, player)).toEqual([['bag:2', DRAUGHT, 3]]);
    const rows = world.db.ledgerOf('char-a').filter((row) => row.reason === 'shop_sell');
    expect(rows.map((row) => [row.itemId, row.qtyDelta, row.currencyDelta])).toEqual([
      [PELT, -5, 0],
      [MACE, -1, 0],
      [DRAUGHT, -1, 0],
      [null, 0, 136],
    ]);
    expect(new Set(rows.map((row) => row.mutationId)).size).toBe(1);
    expectBalanced(world);
    expect(eventsOf(world.log, 'inventory.committed').at(-1)?.mutation.gained).toBeUndefined();
  });

  it('one bad line refuses the whole sale', () => {
    const { world, player } = trading(
      testInventory([
        ['bag:0', PELT, 5],
        ['equip:head', CAP],
        ['bag:1', 'item.trade_relic'],
      ]),
    );
    const good: [string, number] = ['inst-1', 1];
    expect(sell(world, player, [good, ['nobody', 1]], 6).ok).toBe(false);
    expect(sell(world, player, [good, ['inst-2', 1]], 11).ok).toBe(false);
    expect(sell(world, player, [['inst-1', 6]], 36).ok).toBe(false);
    expect(sell(world, player, [good, ['inst-3', 1]], 6).ok).toBe(false);
    expect(sell(world, player, [good], 7).ok).toBe(false);
    expect(sell(world, player, [good, good], 12).ok).toBe(false);
    expect(sell(world, player, [], 1).ok).toBe(false);
    expect(reasons(world)).toEqual([
      'not_found',
      'equipped',
      'not_found',
      'not_sellable',
      'price_changed',
      'invalid',
      'invalid',
    ]);
    expect(world.db.stats.requested).toBe(0);
  });

  it('takes 40 lines, not 41', () => {
    const rows = Array.from({ length: 41 }, (_, i): [string, string] => [`bag:${i}`, CAP]);
    const { world, player } = trading(testInventory(rows), { bagSlots: 41 });
    const lines = (n: number) =>
      Array.from({ length: n }, (_, i): [string, number] => [`inst-${i + 1}`, 1]);
    expect(sell(world, player, lines(41), 205)).toEqual({ ok: false, reason: 'invalid' });
    expect(sell(world, player, lines(40), 200)).toEqual({ ok: true });
    world.sim.step();
    expect(money(world, player)).toBe(200);
    expect(bag(world, player)).toHaveLength(1);
    // The newest ten can be taken back: the last line first.
    const list = buybackOf(world.sim.world, 'char-a');
    expect(list).toHaveLength(10);
    expect(list[0]?.entryId).toMatch(/-39$/);
    expectBalanced(world);
  });
});

describe('shop.buyback', () => {
  it('returns a whole line for the paid price, once', () => {
    const { world, player } = trading(testInventory([['bag:0', PELT, 5]], 0));
    sell(world, player, [['inst-1', 3]], 18);
    world.sim.step();
    const [entry] = buybackOf(world.sim.world, 'char-a');
    expect(entry).toEqual({ entryId: '1-0', itemId: PELT, qty: 3, price: 18 });
    expect(eventsOf(world.log, 'shop.buyback_changed')).toEqual([
      { characterId: 'char-a', entity: player },
    ]);
    expect(buyback(world, player, '1-0')).toEqual({ ok: true });
    world.sim.step();
    expect(bag(world, player)).toEqual([['bag:0', PELT, 5]]);
    expect(money(world, player)).toBe(0);
    expect(buybackOf(world.sim.world, 'char-a')).toEqual([]);
    expect(eventsOf(world.log, 'shop.buyback_changed')).toHaveLength(2);
    expect(buyback(world, player, '1-0')).toEqual({ ok: false, reason: 'buyback_gone' });
    expect(world.db.lootKeys()).toEqual(['buyback:1-0']);
    expect(world.db.ledgerOf('char-a').at(-1)).toMatchObject({
      reason: 'shop_buyback',
      currencyDelta: -18,
      sourceRef: npcId,
    });
    expectBalanced(world);
  });

  it('keeps ten entries, newest first', () => {
    const { world, player } = trading(testInventory([['bag:0', PELT, 20]], 0));
    for (let i = 0; i < 12; i++) {
      expect(sell(world, player, [['inst-1', 1]], 6)).toEqual({ ok: true });
      world.sim.step();
    }
    const ids = buybackOf(world.sim.world, 'char-a').map((entry) => entry.entryId);
    expect(ids).toEqual(Array.from({ length: 10 }, (_, i) => `${12 - i}-0`));
    expect(buyback(world, player, '2-0')).toEqual({ ok: false, reason: 'buyback_gone' });
  });

  it('needs the money and the room', () => {
    const { world, player } = trading(
      testInventory([
        ['bag:0', MACE],
        ['bag:1', PELT, 1],
      ]),
      { bagSlots: 2 },
    );
    sell(world, player, [['inst-1', 1]], 96);
    world.sim.step();
    placeDrop(world, AT, 'item.trade_cap');
    runTicks(world.sim, 3);
    expect(bag(world, player)).toHaveLength(2);
    expect(buyback(world, player, '1-0')).toEqual({ ok: false, reason: 'bag_full' });
    buy(world, player, DRAUGHT, 1, 46);
    expect(buybackOf(world.sim.world, 'char-a')).toHaveLength(1);
    expect(reasons(world)).toEqual(['bag_full', 'bag_full']);
  });
});

describe('shop: who may trade', () => {
  it('no conversation, a conversation without the shop, another NPC, too far, dead', () => {
    const world = tradeWorld();
    const player = world.spawn('char-a', AT, { inventory: testInventory([], 100) });
    buy(world, player, DRAUGHT, 1, 46);
    world.run(NPC_COMMANDS.interact, player, { npcId });
    buy(world, player, DRAUGHT, 1, 46);
    openTrade(world, player);
    world.run(SHOP_COMMANDS.buy, player, {
      npcId: 'npc.test_keeper',
      itemId: DRAUGHT,
      qty: 1,
      total: 46,
    });
    // Commands run before the leash of the same tick.
    world.sim.world.add(player, Position, { x: 40, z: 50, heading: 0 });
    buy(world, player, DRAUGHT, 1, 46);
    buy(world, player, DRAUGHT, 1, 46);
    applyDamage(contextOf(world.sim), player, 10_000, null);
    buy(world, player, DRAUGHT, 1, 46);
    expect(reasons(world)).toEqual([
      'no_session',
      'no_session',
      'no_session',
      'out_of_range',
      'no_session',
      'dead',
    ]);
    expect(world.db.stats.requested).toBe(0);
  });

  it('answers a malformed payload once, and nobody for a missing character', () => {
    const { world, player } = trading(testInventory([], 100));
    expect(world.run(SHOP_COMMANDS.buy, player, { npcId, itemId: DRAUGHT })).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(world.run(SHOP_COMMANDS.sell, player, null).ok).toBe(false);
    expect(rejected(world).map((event) => event.npcId)).toEqual([npcId, '']);
    expect(buy(world, 9999, DRAUGHT, 1, 46)).toEqual({ ok: false, reason: 'invalid' });
    expect(world.run(SHOP_COMMANDS.buy, null, {}).ok).toBe(false);
    expect(rejected(world)).toHaveLength(2);
  });
});

describe('shop: pending mutations', () => {
  it('refuses a second trade while the first is saved', () => {
    const { world, player } = trading(testInventory([['bag:0', PELT, 5]], 0), { delayTicks: 5 });
    expect(sell(world, player, [['inst-1', 5]], 30)).toEqual({ ok: true });
    expect(sell(world, player, [['inst-1', 5]], 30)).toEqual({ ok: false, reason: 'busy' });
    runTicks(world.sim, 10);
    expect(money(world, player)).toBe(30);
    expect(reasons(world)).toEqual(['busy']);
    expectBalanced(world);
  });

  /** An automatic pickup is on its way to the DB. */
  function pickingUp(inventory: InventorySnapshot) {
    const { world, player } = trading(inventory, { delayTicks: 4 });
    placeDrop(world, AT);
    world.sim.step();
    expect(eventsOf(world.log, 'loot.claimed')).toHaveLength(1);
    return { world, player };
  }

  it('waits behind an automatic pickup and then buys', () => {
    const { world, player } = pickingUp(testInventory([], 100));
    expect(buy(world, player, DRAUGHT, 1, 46)).toEqual({ ok: true });
    expect(world.db.stats.requested).toBe(1);
    runTicks(world.sim, 12);
    expect(bag(world, player)).toEqual([
      ['bag:0', PELT, 1],
      ['bag:1', DRAUGHT, 1],
    ]);
    expect(money(world, player)).toBe(54);
    expect(rejected(world)).toEqual([]);
  });

  it('a waiting trade that is refused later answers exactly once', () => {
    const { world, player } = pickingUp(testInventory([], 10));
    expect(buy(world, player, DRAUGHT, 1, 46)).toEqual({ ok: true });
    // A second intent does not fit behind the first.
    expect(buy(world, player, CAP, 1, 29)).toEqual({ ok: false, reason: 'busy' });
    runTicks(world.sim, 12);
    expect(rejected(world)).toEqual([
      { entity: player, action: 'buy', npcId, reason: 'busy' },
      { entity: player, action: 'buy', npcId, reason: 'not_enough_gold', missing: 36 },
    ]);
  });

  /** A pickup whose commit the DB has not answered; `settle` puts the answer into the queue. */
  function slowPickup(inventory: InventorySnapshot) {
    const { world, player } = trading(inventory);
    placeDrop(world, AT);
    const enqueue = world.sim.enqueue.bind(world.sim);
    const held: Command[] = [];
    world.sim.enqueue = (command) => {
      if (command.type === INVENTORY_COMMANDS.commit) held.push(command);
      else enqueue(command);
    };
    world.sim.step();
    expect(held).toHaveLength(1);
    const settle = () => {
      world.sim.enqueue = enqueue;
      held.splice(0).forEach(enqueue);
    };
    return { world, player, settle };
  }
  const mutations = (world: TradeWorld) =>
    eventsOf(world.log, 'inventory.committed').map((event) => event.mutation.reason);

  // The answer of the DB arrives between two player commands of one tick: the pickup is settled, but
  // the first trade still waits for `inventory.resume_deferred` later in that tick.
  it('a double click never buys twice when the pickup settles between the clicks', () => {
    const { world, player, settle } = slowPickup(testInventory([], 100));
    expect(buy(world, player, DRAUGHT, 1, 46)).toEqual({ ok: true });
    settle();
    expect(buy(world, player, DRAUGHT, 1, 46)).toEqual({ ok: false, reason: 'busy' });
    runTicks(world.sim, 5);
    expect(mutations(world)).toEqual(['loot', 'shop_buy']);
    expect(money(world, player)).toBe(54);
    expect(reasons(world)).toEqual(['busy']);
    expectBalanced(world);
  });

  it('a purchase never overtakes the waiting sale that pays for it', () => {
    const { world, player, settle } = slowPickup(testInventory([['bag:0', CAP, 1]], 0));
    expect(sell(world, player, [['inst-1', 1]], 5)).toEqual({ ok: true });
    settle();
    expect(buy(world, player, CAP, 1, 29)).toEqual({ ok: false, reason: 'busy' });
    runTicks(world.sim, 5);
    expect(mutations(world)).toEqual(['loot', 'shop_sell']);
    expect(money(world, player)).toBe(5);
    expect(reasons(world)).toEqual(['busy']);
    expectBalanced(world);
  });

  it('a waiting trade is checked again: the conversation is over', () => {
    const { world, player } = pickingUp(testInventory([], 100));
    buy(world, player, DRAUGHT, 1, 46);
    world.run(NPC_COMMANDS.close, player, {});
    runTicks(world.sim, 12);
    expect(reasons(world)).toEqual(['no_session']);
    expect(money(world, player)).toBe(100);
  });
});

describe('shop: failures and exactly once', () => {
  it.each(['conflict', 'invalid_state', 'not_found', 'db_error'] as const)(
    'a transaction that fails with %s leaves everything as it was',
    (reason) => {
      const { world, player } = trading(testInventory([['bag:0', PELT, 5]], 50));
      world.db.failNext(reason);
      sell(world, player, [['inst-1', 5]], 30);
      world.sim.step();
      world.db.failNext(reason);
      buy(world, player, DRAUGHT, 1, 46);
      world.sim.step();
      expect(reasons(world)).toEqual(['failed', 'failed']);
      expect(money(world, player)).toBe(50);
      expect(bag(world, player)).toEqual([['bag:0', PELT, 5]]);
      expect(buybackOf(world.sim.world, 'char-a')).toEqual([]);
      expect(buy(world, player, DRAUGHT, 1, 46)).toEqual({ ok: true });
    },
  );

  it('a failed buy-back keeps its entry, a claimed one loses it', () => {
    const { world, player } = trading(testInventory([['bag:0', PELT, 5]], 0));
    sell(world, player, [['inst-1', 5]], 30);
    world.sim.step();
    world.db.failNext('db_error');
    buyback(world, player, '1-0');
    world.sim.step();
    expect(buybackOf(world.sim.world, 'char-a')).toHaveLength(1);
    world.db.failNext('already_claimed');
    buyback(world, player, '1-0');
    world.sim.step();
    expect(buybackOf(world.sim.world, 'char-a')).toEqual([]);
    expect(reasons(world)).toEqual(['failed', 'buyback_gone']);
  });

  it('one refused by the ledger budget of the account keeps its entry and says so', () => {
    const { world, player } = trading(testInventory([['bag:0', PELT, 5]], 0));
    sell(world, player, [['inst-1', 5]], 30);
    world.sim.step();
    world.db.failNext('too_fast');
    buyback(world, player, '1-0');
    world.sim.step();
    expect(buybackOf(world.sim.world, 'char-a')).toHaveLength(1);
    expect(reasons(world)).toEqual(['too_fast']);
  });

  it('sell → disconnect → commit → rejoin: the entry is there and usable once', () => {
    const { world, player } = trading(testInventory([['bag:0', PELT, 5]], 0), { delayTicks: 5 });
    sell(world, player, [['inst-1', 5]], 30);
    world.leave('char-a');
    runTicks(world.sim, 10);
    expect(eventsOf(world.log, 'shop.buyback_changed')).toEqual([
      { characterId: 'char-a', entity: null },
    ]);
    const back = world.spawn('char-a', AT, { inventory: world.db.snapshotOf('char-a')! });
    expect(money(world, back)).toBe(30);
    openTrade(world, back);
    expect(buyback(world, back, '1-0')).toEqual({ ok: true });
    runTicks(world.sim, 10);
    expect(bag(world, back)).toEqual([['bag:0', PELT, 5]]);
    expect(buyback(world, back, '1-0')).toEqual({ ok: false, reason: 'buyback_gone' });
    expectBalanced(world);
  });

  it('a commit after the return (applied: false) still fills the list', () => {
    const { world, player } = trading(testInventory([['bag:0', PELT, 5]], 0), { delayTicks: 8 });
    sell(world, player, [['inst-1', 5]], 30);
    world.leave('char-a');
    // The DB already has the sale; the sim hears about it only now.
    const back = world.spawn('char-a', AT, { inventory: world.db.snapshotOf('char-a')! });
    runTicks(world.sim, 10);
    expect(eventsOf(world.log, 'inventory.committed').at(-1)?.applied).toBe(false);
    expect(eventsOf(world.log, 'shop.buyback_changed')).toEqual([
      { characterId: 'char-a', entity: back },
    ]);
    expect(buybackOf(world.sim.world, 'char-a')).toHaveLength(1);
    expect(money(world, back)).toBe(30);
  });

  it('a buy-back asked again after a quick return is delivered once', () => {
    const { world, player } = trading(testInventory([['bag:0', PELT, 5]], 60));
    sell(world, player, [['inst-1', 5]], 30);
    world.sim.step();
    world.db.setDelayTicks(12);
    expect(buyback(world, player, '1-0')).toEqual({ ok: true });
    world.leave('char-a');
    const back = world.spawn('char-a', AT, { inventory: world.db.snapshotOf('char-a')! });
    openTrade(world, back);
    // The first commit has not arrived, so the entry is still offered; the claim key decides.
    expect(buyback(world, back, '1-0')).toEqual({ ok: true });
    runTicks(world.sim, 30);
    expect(reasons(world)).toEqual(['buyback_gone']);
    expect(money(world, back)).toBe(60);
    expect(bag(world, back)).toEqual([['bag:0', PELT, 5]]);
    expect(buybackOf(world.sim.world, 'char-a')).toEqual([]);
    expectBalanced(world);
  });
});

describe('shop: how long sold things are kept', () => {
  const sold = () => {
    const { world, player } = trading(testInventory([['bag:0', PELT, 5]], 0), {
      shop: { buyback_keep_s: 100 },
    });
    sell(world, player, [['inst-1', 5]], 30);
    world.sim.step();
    return world;
  };

  it('in the zone for good, after leaving for the given time', () => {
    const world = sold();
    runTicks(world.sim, 1300);
    expect(buybackOf(world.sim.world, 'char-a')).toHaveLength(1);
    world.leave('char-a');
    runTicks(world.sim, 900);
    world.spawn('char-a', AT);
    runTicks(world.sim, 1300);
    expect(buybackOf(world.sim.world, 'char-a')).toHaveLength(1);
  });

  it('is gone on a late return and swept without one', () => {
    const late = sold();
    late.leave('char-a');
    runTicks(late.sim, 1010);
    late.spawn('char-a', AT);
    expect(buybackOf(late.sim.world, 'char-a')).toEqual([]);
    const swept = sold();
    swept.leave('char-a');
    runTicks(swept.sim, 990);
    expect(buybackOf(swept.sim.world, 'char-a')).toHaveLength(1);
    runTicks(swept.sim, 700);
    expect(buybackOf(swept.sim.world, 'char-a')).toEqual([]);
  });
});

it('shop: the bag commands and the offers of the shop', () => {
  const { world, player } = trading(testInventory([['bag:0', CAP]], 0));
  expect(shopOffersOf(world.sim.content, TEST_SHOP_ID)).toEqual([
    { itemId: DRAUGHT, price: 46 },
    { itemId: MACE, price: 552 },
    { itemId: CAP, price: 29 },
  ]);
  // Equipping during a trade keeps it; the worn piece can no longer be sold.
  world.run(INVENTORY_COMMANDS.equip, player, { instanceId: 'inst-1' });
  world.sim.step();
  expect(sell(world, player, [['inst-1', 1]], 5)).toEqual({ ok: false, reason: 'equipped' });
});
