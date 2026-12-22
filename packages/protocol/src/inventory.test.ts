/**
 * M5 contract smoke tests (docs/milestones/M5.md §3). Writers add cases; the shapes are frozen.
 */
import { describe, expect, it } from 'vitest';
import {
  CLIENT_MESSAGE_RATE_LIMITS,
  EQUIP_SLOTS,
  GmCommandSchema,
  INVENTORY_CLIENT_MESSAGE_SCHEMAS,
  INVENTORY_REJECT_REASONS,
  LOOT_REJECT_REASONS,
  lootKey,
  parseClientMessage,
  SlotKeySchema,
} from './index';

const UUID = '7d444840-9dc0-11d1-b245-5ffdce74fad2';

describe('slot keys', () => {
  it('accepts bag:0..bag:99 and every equip slot', () => {
    for (const key of ['bag:0', 'bag:9', 'bag:39', 'bag:99']) {
      expect(SlotKeySchema.safeParse(key).success).toBe(true);
    }
    for (const slot of EQUIP_SLOTS) {
      expect(SlotKeySchema.safeParse(`equip:${slot}`).success).toBe(true);
    }
  });

  it('rejects leading zeros, out-of-range places and unknown slots', () => {
    for (const key of ['bag:00', 'bag:01', 'bag:100', 'bag:-1', 'equip:ring', 'tmp:1', 'bag:']) {
      expect(SlotKeySchema.safeParse(key).success).toBe(false);
    }
  });
});

describe('M5 client messages', () => {
  it('are registered with rate limits', () => {
    for (const type of Object.keys(INVENTORY_CLIENT_MESSAGE_SCHEMAS)) {
      expect(CLIENT_MESSAGE_RATE_LIMITS).toHaveProperty(type);
    }
  });

  it('rejects malformed payloads', () => {
    expect(parseClientMessage('loot_pickup', { lootId: -1 }).ok).toBe(false);
    expect(parseClientMessage('item_equip', { instanceId: 'nope' }).ok).toBe(false);
    expect(
      parseClientMessage('item_unequip', { slot: 'right_hand', toSlot: 'equip:head' }).ok,
    ).toBe(false);
    expect(parseClientMessage('item_move', { from: 'bag:1', to: 'equip:head' }).ok).toBe(false);
    expect(parseClientMessage('item_destroy', { instanceId: UUID, qty: 2 }).ok).toBe(false);
  });

  it('accepts /gm give and bounds the quantity', () => {
    const give = { cmd: 'give', target: 'Bořivoj', itemId: 'item.oak_cudgel', qty: 3 };
    expect(GmCommandSchema.safeParse(give).success).toBe(true);
    expect(GmCommandSchema.safeParse({ ...give, itemId: 'currency.gold', qty: 999 }).success).toBe(
      true,
    );
    expect(GmCommandSchema.safeParse({ ...give, qty: 1000 }).success).toBe(false);
    expect(GmCommandSchema.safeParse({ ...give, itemId: 'mob.grey_wolf' }).success).toBe(false);
  });
});

describe('M5 reason maps and keys', () => {
  it('maps every reason to an i18n key', () => {
    const entries: Array<{ i18nKey: string }> = [
      ...Object.values(LOOT_REJECT_REASONS),
      ...Object.values(INVENTORY_REJECT_REASONS),
    ];
    for (const entry of entries) expect(entry.i18nKey).toMatch(/^[a-z_.]+$/);
    expect(lootKey(42)).toBe('42');
  });
});
