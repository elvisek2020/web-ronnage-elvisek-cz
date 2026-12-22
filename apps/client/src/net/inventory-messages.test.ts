import { SIT_STAND_FIRST_I18N_KEY } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import {
  isSlotKey,
  MAX_INVENTORY_ITEMS,
  toInventory,
  toInventoryDelta,
  toInventoryRejected,
  toLootRejected,
} from './inventory-messages';

const ITEM = {
  slot: 'bag:0',
  instanceId: '00000000-0000-4000-8000-000000000001',
  itemId: 'item.healing_draught',
  qty: 2,
};

describe('isSlotKey', () => {
  it('accepts bag and paper-doll keys only', () => {
    expect(isSlotKey('bag:0')).toBe(true);
    expect(isSlotKey('bag:39')).toBe(true);
    expect(isSlotKey('equip:right_hand')).toBe(true);
    expect(isSlotKey('bag:01')).toBe(false);
    expect(isSlotKey('equip:ring')).toBe(false);
    expect(isSlotKey('tmp:x')).toBe(false);
    expect(isSlotKey(3)).toBe(false);
  });
});

describe('toInventory', () => {
  it('copies a valid full inventory and drops broken items', () => {
    const message = toInventory({
      revision: 4,
      bagSlots: 40,
      currency: 120,
      items: [ITEM, { ...ITEM, slot: 'nowhere' }, { ...ITEM, slot: 'bag:1', qty: 0 }],
      extra: true,
    });
    expect(message).toEqual({ revision: 4, bagSlots: 40, currency: 120, items: [ITEM] });
  });

  it('keeps one item per slot and caps the list', () => {
    const many = Array.from({ length: MAX_INVENTORY_ITEMS + 20 }, (_, index) => ({
      ...ITEM,
      slot: `bag:${index % 100}`,
    }));
    const message = toInventory({ revision: 0, bagSlots: 100, currency: 0, items: many });
    expect(message?.items.length).toBe(100);
  });

  it('rejects broken envelopes', () => {
    expect(toInventory(null)).toBeNull();
    expect(toInventory({ revision: -1, bagSlots: 40, currency: 0, items: [] })).toBeNull();
    expect(toInventory({ revision: 0, bagSlots: 101, currency: 0, items: [] })).toBeNull();
    expect(toInventory({ revision: 0, bagSlots: 40, currency: 1.5, items: [] })).toBeNull();
    expect(toInventory({ revision: 0, bagSlots: 40, currency: 0, items: {} })).toBeNull();
  });
});

describe('toInventoryDelta', () => {
  it('copies a delta with optional currency and gained entries', () => {
    expect(
      toInventoryDelta({
        revision: 5,
        reason: 'loot',
        upserted: [ITEM],
        removed: ['bag:3', 'bogus'],
        currency: 130,
        gained: [
          { itemId: 'currency.gold', qty: 10 },
          { itemId: '', qty: 1 },
        ],
      }),
    ).toEqual({
      revision: 5,
      reason: 'loot',
      upserted: [ITEM],
      removed: ['bag:3'],
      currency: 130,
      gained: [{ itemId: 'currency.gold', qty: 10 }],
    });
    expect(toInventoryDelta({ revision: 6, reason: 'move', upserted: [], removed: [] })).toEqual({
      revision: 6,
      reason: 'move',
      upserted: [],
      removed: [],
    });
  });

  it('rejects unknown reasons and broken fields', () => {
    expect(
      toInventoryDelta({ revision: 1, reason: 'steal', upserted: [], removed: [] }),
    ).toBeNull();
    expect(toInventoryDelta({ revision: 1, reason: 'use', upserted: [] })).toBeNull();
    expect(
      toInventoryDelta({ revision: 1, reason: 'use', upserted: [], removed: [], currency: -2 }),
    ).toBeNull();
  });
});

describe('rejections', () => {
  it('takes the text from the protocol table and falls back for unknown reasons', () => {
    expect(
      toInventoryRejected({
        action: 'use',
        reason: 'cooldown',
        i18nKey: 'evil',
        params: { seconds: 4, bad: { x: 1 }, 'Weird-Key': 1 },
      }),
    ).toEqual({
      action: 'use',
      reason: 'cooldown',
      i18nKey: 'error.inventory.cooldown',
      params: { seconds: 4 },
    });
    expect(toInventoryRejected({ action: 'equip', reason: 'nope' })).toEqual({
      action: 'equip',
      reason: 'invalid',
      i18nKey: 'error.invalid_message',
    });
    expect(toInventoryRejected({ action: 'sell', reason: 'busy' })).toBeNull();
    expect(toLootRejected({ lootId: 7, reason: 'not_owner' })).toEqual({
      lootId: 7,
      reason: 'not_owner',
      i18nKey: 'error.loot.not_owner',
    });
    expect(toLootRejected({ lootId: null, reason: '???' })).toEqual({
      lootId: null,
      reason: 'failed',
      i18nKey: 'error.inventory.failed',
    });
    expect(toLootRejected({ lootId: 'x', reason: 'busy' })).toBeNull();
  });
});

describe('loot_rejected stand-first key (M4.9)', () => {
  it('keeps the marker key only on an out_of_range refusal', () => {
    expect(
      toLootRejected({ lootId: 4, reason: 'out_of_range', i18nKey: SIT_STAND_FIRST_I18N_KEY }),
    ).toEqual({ lootId: 4, reason: 'out_of_range', i18nKey: SIT_STAND_FIRST_I18N_KEY });
    expect(toLootRejected({ lootId: 4, reason: 'out_of_range', i18nKey: 'evil' })).toEqual({
      lootId: 4,
      reason: 'out_of_range',
      i18nKey: 'error.loot.out_of_range',
    });
    expect(
      toLootRejected({ lootId: 4, reason: 'not_owner', i18nKey: SIT_STAND_FIRST_I18N_KEY }),
    ).toEqual({ lootId: 4, reason: 'not_owner', i18nKey: 'error.loot.not_owner' });
  });
});

describe('loot_rejected auto flag (M4.10)', () => {
  it('keeps auto: true of the automatic pickup and drops anything else', () => {
    expect(toLootRejected({ lootId: 3, reason: 'inventory_full', auto: true })).toEqual({
      lootId: 3,
      reason: 'inventory_full',
      i18nKey: 'error.loot.inventory_full',
      auto: true,
    });
    expect(toLootRejected({ lootId: 3, reason: 'inventory_full', auto: 'yes' })).toEqual({
      lootId: 3,
      reason: 'inventory_full',
      i18nKey: 'error.loot.inventory_full',
    });
  });
});
