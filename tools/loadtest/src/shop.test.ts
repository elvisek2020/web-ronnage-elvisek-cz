import type { ContentBundle, Item, NpcRoute } from '@ronnage/content-schema';
import type { ShopOpenMessage } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import {
  addShopCounters,
  emptyShopCounters,
  isShopBot,
  SHOP_TIMING,
  ShopController,
  shopProblems,
  shopWorldOf,
} from './shop';

const ZONE = 'zone.test_market';
const TRADER = 'npc.test_trader'; // at (58, 50)
const ware = (id: string, type: Item['type'], price: number, extra: Partial<Item> = {}) => ({
  id,
  type,
  price,
  ...extra,
});
/** Only what `shopWorldOf` reads. */
const content = {
  zones: {
    [ZONE]: {
      id: ZONE,
      npcs: [
        { npc: 'npc.test_keeper', x: 50, z: 51, face: { x: 0, z: 0 } },
        { npc: TRADER, x: 58, z: 50, face: { x: 0, z: 0 } },
      ],
    },
  },
  npcs: { [TRADER]: { shop: 'shop.test_goods' }, 'npc.test_keeper': {} },
  items: {
    'item.trade_draught': ware('item.trade_draught', 'consumable', 40, {
      use: { kind: 'restore_hp', amount: 60 },
    }),
    'item.trade_mace': ware('item.trade_mace', 'weapon', 480),
    'item.trade_cap': ware('item.trade_cap', 'armor', 25),
    'item.trade_pelt': ware('item.trade_pelt', 'material', 6),
    'item.trade_relic': ware('item.trade_relic', 'material', 0),
  },
  balance: {
    npc: { approach_max_m: 40 },
    shop: { sell_factor: { material: 1, weapon: 0.2, armor: 0.2, consumable: 0.25 } },
  },
} as unknown as ContentBundle;
const world = shopWorldOf(content);
const near = { x: 50, z: 50, moving: false };

const OPEN: ShopOpenMessage = {
  npcId: TRADER,
  shopId: 'shop.test_goods',
  nameKey: 'shop.test_goods.name',
  offers: [
    { itemId: 'item.trade_mace', price: 552 },
    { itemId: 'item.trade_draught', price: 46 },
  ],
  buyback: [],
};
const item = (slot: string, itemId: string, qty = 1) => ({
  slot,
  instanceId: `id-${slot}`,
  itemId,
  qty,
});

/** A controller whose first trip is due at once. */
function bot(currency: number, items = [item('bag:0', 'item.trade_pelt', 4)]) {
  const shop = new ShopController(
    world,
    () => 0,
    0,
    (x, z) => ({ x, z }),
  );
  shop.onInventory({ revision: 1, bagSlots: 20, currency, items });
  return shop;
}
/** Walks a trip up to the open shop and returns the first trade. */
function open(shop: ShopController, message = OPEN) {
  expect(shop.tick(0, ZONE, near, true)).toEqual({
    type: 'npc_interact',
    payload: { npcId: TRADER },
  });
  shop.onDialogue({
    npcId: TRADER,
    node: 'first',
    textKey: 'npc_text.test.first',
    options: [
      { id: 'news', kind: 'goto', textKey: 'npc_text.test.q_news' },
      { id: 'wares', kind: 'shop', textKey: 'npc_text.test.shop' },
    ],
  });
  expect(shop.tick(250, ZONE, near, true)).toEqual({
    type: 'npc_choose',
    payload: { npcId: TRADER, node: 'first', option: 'wares' },
  });
  shop.onShopOpen(message);
  return shop.tick(500, ZONE, near, true);
}

it('nobody shops at a trader who walks (M6.5)', () => {
  const zone = content.zones[ZONE]!;
  const npcs = zone.npcs.map((npc) => ({ ...npc, route: {} as NpcRoute }));
  expect(world.traders[ZONE]).toHaveLength(1);
  const walking = { ...content, zones: { [ZONE]: { ...zone, npcs } } };
  expect(shopWorldOf(walking).traders[ZONE]).toEqual([]);
});

describe('ShopController', () => {
  it('sells the junk, buys the cheapest draught and leaves', () => {
    const shop = bot(30);
    expect(open(shop)).toEqual({
      type: 'shop_sell',
      payload: { npcId: TRADER, lines: [{ instanceId: 'id-bag:0', qty: 4 }], total: 24 },
    });
    expect(shop.tick(750, ZONE, near, true)).toBeNull();
    shop.onDelta({
      revision: 2,
      reason: 'shop_sell',
      upserted: [],
      removed: ['bag:0'],
      currency: 54,
    });
    expect(shop.tick(1000, ZONE, near, true)).toEqual({
      type: 'shop_buy',
      payload: { npcId: TRADER, itemId: 'item.trade_draught', qty: 1, total: 46 },
    });
    shop.onDelta({
      revision: 3,
      reason: 'shop_buy',
      upserted: [item('bag:0', 'item.trade_draught')],
      removed: [],
      currency: 8,
    });
    expect(shop.tick(1250, ZONE, near, true)).toEqual({ type: 'npc_close', payload: {} });
    expect(shop.busy).toBe(false);
    expect(shop.counters).toMatchObject({ trips: 1, opened: 1, finished: 1, sold: 1, bought: 1 });
    // About a minute until the next one (random 0: the shortest pause).
    expect(shop.tick(1250 + 41_000, ZONE, near, true)).toBeNull();
    expect(shop.tick(1250 + 42_000, ZONE, near, true)?.type).toBe('npc_interact');
    expect(shopProblems(shop.counters)).toEqual([]);
  });

  it('without money it takes its sale back; worn and unsellable things stay', () => {
    const shop = bot(0, [
      item('equip:head', 'item.trade_cap'),
      item('bag:0', 'item.trade_relic'),
      item('bag:1', 'item.trade_draught', 3),
    ]);
    expect(open(shop)).toEqual({
      type: 'shop_sell',
      payload: { npcId: TRADER, lines: [{ instanceId: 'id-bag:1', qty: 1 }], total: 10 },
    });
    shop.onDelta({
      revision: 2,
      reason: 'shop_sell',
      upserted: [item('bag:1', 'item.trade_draught', 2)],
      removed: [],
      currency: 10,
    });
    shop.onBuybackList({
      npcId: TRADER,
      entries: [{ entryId: '7-0', itemId: 'item.trade_draught', qty: 1, price: 10 }],
    });
    expect(shop.tick(1000, ZONE, near, true)).toEqual({
      type: 'shop_buyback',
      payload: { npcId: TRADER, entryId: '7-0' },
    });
  });

  it('walks towards a far trader first, not across the map, and never out of a fight', () => {
    const shop = bot(0);
    const far = { x: 58, z: 170, moving: false };
    expect(shop.tick(0, ZONE, far, false)).toBeNull();
    expect(shop.tick(0, ZONE, { ...far, z: 260 }, true)).toBeNull();
    expect(shop.counters.trips).toBe(0);
    const due = SHOP_TIMING.retryMs;
    expect(shop.tick(due, ZONE, far, true)).toMatchObject({
      type: 'move_to',
      payload: { x: 58, z: 120 },
    });
    expect(shop.tick(due + 250, ZONE, far, true)).toBeNull();
    expect(shop.tick(due + 5000, ZONE, { ...far, z: 140, moving: true }, true)).toBeNull();
    expect(shop.tick(due + 9000, ZONE, { ...far, z: 80 }, true)?.type).toBe('npc_interact');
  });

  it('gives up on a refusal, a lost conversation and an unanswered trade', () => {
    const refused = bot(0);
    refused.tick(0, ZONE, near, true);
    refused.onNpcRejected(100, 'in_combat');
    expect(refused.busy).toBe(false);
    expect(refused.counters.npcRejected).toEqual({ in_combat: 1 });

    const left = bot(0);
    open(left);
    left.onClosed(600, 'attacked');
    expect(left.busy).toBe(false);
    expect(left.counters.closed).toEqual({ attacked: 1 });

    const silent = bot(0);
    open(silent);
    expect(silent.tick(500 + SHOP_TIMING.answerTimeoutMs, ZONE, near, true)?.type).toBe(
      'npc_close',
    );
    expect(silent.counters.unanswered).toBe(1);

    const busy = bot(100);
    open(busy);
    busy.onShopRejected(600, 'busy');
    expect(busy.tick(750, ZONE, near, true)?.type).toBe('shop_buy');
    busy.onShopRejected(800, 'no_session');
    expect(busy.busy).toBe(false);
  });
});

describe('shop summary', () => {
  it('fails on refusals only a broken server explains, on silence and on no trade', () => {
    const counters = { ...emptyShopCounters(), sold: 1 };
    expect(shopProblems({ ...counters, shopRejected: { busy: 3, not_enough_gold: 1 } })).toEqual(
      [],
    );
    expect(shopProblems({ ...counters, shopRejected: { failed: 2 } })).toEqual([
      'shop: unexpected refusals (failed 2)',
    ]);
    expect(shopProblems({ ...emptyShopCounters(), unanswered: 1 })).toEqual([
      'shop: 1 unanswered trade(s)',
      'shop: nobody traded',
    ]);
  });

  it('adds counters and spreads the share', () => {
    const into = { ...emptyShopCounters(), closed: { left: 1 } };
    addShopCounters(into, { ...emptyShopCounters(), sold: 2, closed: { left: 2, ended: 1 } });
    expect(into).toMatchObject({ sold: 2, closed: { left: 3, ended: 1 } });
    expect(Array.from({ length: 10 }, (_, i) => isShopBot(i, 0.2)).filter(Boolean)).toHaveLength(2);
    expect(isShopBot(3, 0)).toBe(false);
  });
});
