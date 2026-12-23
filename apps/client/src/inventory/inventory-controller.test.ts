import { describe, expect, it, vi } from 'vitest';
import type { JournalEntry } from '../chat/journal';
import type { LootSnapshot } from '../net/zone-state';
import {
  InventoryController,
  type DestroyRequest,
  type LootToastContent,
} from './inventory-controller';
import type { InventorySend } from './inventory-net';
import { TEST_ITEM_CATALOG } from './item-catalog';

const t = (key: string, params?: Record<string, string | number>) =>
  params ? `${key}${JSON.stringify(params)}` : key;
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const draught = { slot: 'bag:0', instanceId: id(2), itemId: 'item.test_draught', qty: 3 };

function setup() {
  const sent: Array<[string, unknown]> = [];
  const send = ((type: string, payload: unknown) => {
    sent.push([type, payload]);
    return true;
  }) as unknown as InventorySend;
  const notices: Array<[string, unknown]> = [];
  const toasts: Array<[LootToastContent, string | undefined]> = [];
  const journal: JournalEntry[] = [];
  const destroys: DestroyRequest[] = [];
  const loot = { upsertLoot: vi.fn(), removeLoot: vi.fn(), clearLoot: vi.fn() };
  const sounds = { pickup: vi.fn() };
  const errors = { record: vi.fn(), entries: () => [], size: 0, clear: vi.fn() };
  let seq = 0;
  const controller = new InventoryController({
    t,
    catalog: TEST_ITEM_CATALOG,
    send,
    movement: { next: () => seq + 1, commit: (value) => (seq = value) },
    notice: (key, params) => notices.push([key, params]),
    toast: (text, color) => toasts.push([text, color]),
    journal: (entry) => journal.push(entry),
    openDestroy: (request) => destroys.push(request),
    loot,
    sounds,
    errors,
    now: () => 0,
  });
  controller.onInventory({ revision: 1, bagSlots: 40, currency: 10, items: [draught] });
  return {
    controller,
    sent,
    notices,
    toasts,
    journal,
    destroys,
    loot,
    sounds,
    errors,
  };
}

describe('InventoryController', () => {
  it('turns a loot delta into toasts, Deník lines and the pickup sound', () => {
    const s = setup();
    s.controller.onInventoryDelta({
      revision: 2,
      reason: 'loot',
      upserted: [{ ...draught, qty: 5 }],
      removed: [],
      currency: 22,
      gained: [
        { itemId: 'item.test_draught', qty: 2 },
        { itemId: 'currency.gold', qty: 12 },
      ],
    });
    expect(s.controller.model.currency).toBe(22);
    expect(s.journal).toEqual([
      { i18nKey: 'ui.loot.journal_item_qty', params: { item: 'item.test_draught.name', qty: 2 } },
      {
        i18nKey: 'ui.loot.journal_currency',
        params: { amount: 'currency.gold.amount{"count":12}' },
      },
    ]);
    expect(s.toasts).toEqual([
      [
        {
          text: 'ui.loot.toast_item_qty{"item":"item.test_draught.name","qty":2}',
          itemId: 'item.test_draught',
          icon: 'potion_red',
        },
        '#d9d4c7',
      ],
      [
        {
          text: 'ui.loot.toast_currency{"amount":"currency.gold.amount{\\"count\\":12}"}',
          itemId: 'currency.gold',
          icon: 'junk',
        },
        '#d9d4c7',
      ],
    ]);
    expect(s.sounds.pickup).toHaveBeenCalledTimes(1);
  });

  // M6.1: the reward of a quest is shown by its completion moment.
  it.each(['event_reward', 'quest_reward'] as const)(
    'M5.1: %s writes the Deník lines but no loot toast and no pickup sound',
    (reason) => {
      const s = setup();
      s.controller.onInventoryDelta({
        revision: 2,
        reason,
        upserted: [{ ...draught, qty: 5 }],
        removed: [],
        currency: 30,
        gained: [
          { itemId: 'currency.gold', qty: 20 },
          { itemId: 'item.test_draught', qty: 2 },
        ],
      });
      expect(s.controller.model.currency).toBe(30);
      expect(s.journal.map((entry) => entry.i18nKey)).toEqual([
        'ui.loot.journal_currency',
        'ui.loot.journal_item_qty',
      ]);
      expect(s.toasts).toEqual([]);
      expect(s.sounds.pickup).not.toHaveBeenCalled();
    },
  );

  it('logs revision gaps and keeps the delta out', () => {
    const s = setup();
    s.controller.onInventoryDelta({
      revision: 5,
      reason: 'loot',
      upserted: [],
      removed: ['bag:0'],
      gained: [{ itemId: 'item.test_cap', qty: 1 }],
    });
    expect(s.controller.model.at('bag:0')).toBeDefined();
    expect(s.errors.record).toHaveBeenCalledWith(
      'error',
      'inventory_delta revision gap: known 1, got 5',
      'inventory',
    );
    expect(s.journal).toEqual([]);
    expect(s.toasts).toEqual([]);
  });

  it('writes „Použito“ for a consumed draught', () => {
    const s = setup();
    s.controller.onInventoryDelta({
      revision: 2,
      reason: 'use',
      upserted: [{ ...draught, qty: 2 }],
      removed: [],
    });
    expect(s.journal).toEqual([
      { i18nKey: 'ui.loot.journal_used', params: { item: 'item.test_draught.name' } },
    ]);
    expect(s.sounds.pickup).not.toHaveBeenCalled();
  });

  it('shows rejections with the protocol key and frees the panel', () => {
    const s = setup();
    s.controller.equip(id(9));
    expect(s.controller.net.busy).toBe(true);
    s.controller.onInventoryRejected({
      action: 'equip',
      reason: 'level_too_low',
      i18nKey: 'error.inventory.level_too_low',
      params: { level: 4 },
    });
    expect(s.controller.net.busy).toBe(false);
    s.controller.onLootRejected({
      lootId: 3,
      reason: 'not_owner',
      i18nKey: 'error.loot.not_owner',
    });
    expect(s.notices).toEqual([
      ['error.inventory.level_too_low', { level: 4 }],
      ['error.loot.not_owner', undefined],
    ]);
  });

  it('mirrors state.loot into the model and the render sink', () => {
    const s = setup();
    const drop: LootSnapshot = {
      id: 77,
      itemId: 'item.test_cap',
      nameKey: 'item.test_cap.name',
      rarity: 'common',
      qty: 1,
      x: 0,
      z: 0,
      ownerId: 0,
      isProtected: false,
      expiring: false,
    };
    s.controller.lootAdded(drop);
    s.controller.lootChanged({ ...drop, ownerId: 4, isProtected: true });
    expect(s.controller.loot.get(77)?.ownerId).toBe(4);
    s.controller.lootRemoved(77);
    expect(s.loot.upsertLoot).toHaveBeenCalledTimes(2);
    expect(s.loot.removeLoot).toHaveBeenCalledWith(77);
    expect(s.controller.pickupAt(77)).toBe(true);
    expect(s.sent).toEqual([['loot_pickup', { lootId: 77, seq: 1 }]]);
  });

  it('confirms before destroying', () => {
    const s = setup();
    s.controller.confirmDestroy(draught);
    expect(s.destroys[0]).toMatchObject({
      name: 'item.test_draught.name',
      qty: 3,
      icon: 'potion_red',
    });
    expect(s.sent).toEqual([]);
    s.destroys[0]?.confirm();
    expect(s.sent).toEqual([['item_destroy', { instanceId: id(2) }]]);
  });

  it('a new room forgets inventory and drops', () => {
    const s = setup();
    s.controller.roomChanged();
    expect(s.controller.model.loaded).toBe(false);
    expect(s.loot.clearLoot).toHaveBeenCalled();
  });
});

describe('InventoryController M4.10 auto loot', () => {
  const drop: LootSnapshot = {
    id: 40,
    itemId: 'item.test_draught',
    nameKey: 'item.test_draught.name',
    rarity: 'common',
    qty: 2,
    x: 0,
    z: 0,
    ownerId: 0,
    isProtected: false,
    expiring: false,
  };

  it('a full bag of the automatic pickup is one quiet Deník line per drop (no notice)', () => {
    const s = setup();
    s.controller.lootAdded(drop);
    const rejected = {
      lootId: 40,
      reason: 'inventory_full' as const,
      i18nKey: 'error.loot.inventory_full',
      auto: true as const,
    };
    s.controller.onLootRejected(rejected);
    s.controller.onLootRejected(rejected);
    expect(s.notices).toEqual([]);
    expect(s.journal).toEqual([
      {
        i18nKey: 'ui.auto_loot.bag_full',
        params: { item: 'ui.loot.label_qty{"name":"item.test_draught.name","qty":2}' },
      },
    ]);
    // The drop vanished and a new one with the same id (new room) may be reported again.
    s.controller.lootRemoved(40);
    s.controller.onLootRejected(rejected);
    expect(s.journal).toHaveLength(2);
    expect(s.journal[1]).toEqual({ i18nKey: 'error.loot.inventory_full' });
  });

  it('a manual refusal keeps the HUD notice', () => {
    const s = setup();
    s.controller.onLootRejected({
      lootId: 40,
      reason: 'inventory_full',
      i18nKey: 'error.loot.inventory_full',
    });
    expect(s.notices).toEqual([['error.loot.inventory_full', undefined]]);
    expect(s.journal).toEqual([]);
  });
});

describe('InventoryController M6 trades', () => {
  const pieces = (item: string, qty: number) =>
    `ui.loot.label_qty${JSON.stringify({ name: `${item}.name`, qty })}`;
  const gold = (count: number) => `currency.gold.amount${JSON.stringify({ count })}`;

  it('a purchase is one Deník line with its price: no toast, no pickup sound', () => {
    const s = setup();
    s.controller.onInventoryDelta({
      revision: 2,
      reason: 'shop_buy',
      upserted: [{ ...draught, qty: 5 }],
      removed: [],
      currency: 2,
      gained: [{ itemId: 'item.test_draught', qty: 2 }],
    });
    expect(s.toasts).toEqual([]);
    expect(s.sounds.pickup).not.toHaveBeenCalled();
    expect(s.journal).toEqual([
      {
        i18nKey: 'ui.shop.journal_buy',
        params: { items: pieces('item.test_draught', 2), amount: gold(8) },
      },
    ]);
  });

  it('a sale names what left the bag, whole stacks and parts', () => {
    const s = setup();
    const cap = { slot: 'bag:1', instanceId: id(7), itemId: 'item.test_cap', qty: 1 };
    s.controller.onInventory({ revision: 1, bagSlots: 40, currency: 10, items: [draught, cap] });
    s.controller.onInventoryDelta({
      revision: 2,
      reason: 'shop_sell',
      upserted: [{ ...draught, qty: 1 }],
      removed: ['bag:1'],
      currency: 32,
    });
    expect(s.journal).toEqual([
      {
        i18nKey: 'ui.shop.journal_sell',
        params: {
          items: `item.test_cap.name, ${pieces('item.test_draught', 2)}`,
          amount: gold(22),
        },
      },
    ]);
    expect(s.toasts).toEqual([]);
  });
});
