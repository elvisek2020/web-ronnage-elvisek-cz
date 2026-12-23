/** Test fixture of the trade rules: a small stock, a bag and buyers (never imported by the client). */
import type { ItemCatalog, ItemCatalogEntry } from '@ronnage/content-schema';
import type { InventoryItemView, ShopOffer } from '@ronnage/protocol';
import { InventoryModel } from '../inventory/inventory-model';
import { TEST_ITEM_CATALOG } from '../inventory/item-catalog';
import type { Buyer } from './shop-model';

const entry = (id: string, over: Partial<ItemCatalogEntry>): ItemCatalogEntry => ({
  id: `item.${id}`,
  nameKey: `item.${id}.name`,
  descriptionKey: null,
  type: 'armor',
  slot: null,
  rarity: 'common',
  icon: 'junk',
  visual: null,
  classes: null,
  reqLevel: 1,
  stats: null,
  use: null,
  maxStack: 1,
  price: 10,
  sellPrice: 2,
  ...over,
});

const WARDEN_ONLY = ['class.warden'];
const MAGE_ONLY = ['class.rune_mage'];
const entries: ItemCatalogEntry[] = [
  entry('vest', { slot: 'chest', stats: { pdef: 4 }, price: 35, sellPrice: 7 }),
  entry('jerkin', {
    slot: 'chest',
    stats: { pdef: 7, max_hp: 10 },
    rarity: 'uncommon',
    price: 160,
    sellPrice: 32,
    reqLevel: 3,
  }),
  entry('guild_armor', {
    slot: 'chest',
    stats: { pdef: 12, max_hp: 30 },
    rarity: 'uncommon',
    reqLevel: 6,
    classes: WARDEN_ONLY,
  }),
  entry('robe', { slot: 'chest', stats: { pdef: 2, max_mp: 20 }, classes: MAGE_ONLY }),
  entry('cap', { slot: 'head', stats: { pdef: 2 } }),
  entry('hood', {
    slot: 'head',
    stats: { pdef: 3 },
    rarity: 'uncommon',
    price: 120,
    sellPrice: 24,
  }),
  entry('silk_gloves', {
    slot: 'hands',
    stats: { matk: 3, mdef: 3, atk_speed_pct: 4 },
    rarity: 'rare',
    sellPrice: 76,
  }),
  entry('club', { type: 'weapon', slot: 'right_hand', stats: { patk: 8 }, classes: WARDEN_ONLY }),
  entry('swift_mace', {
    type: 'weapon',
    slot: 'right_hand',
    stats: { patk: 6, atk_speed_pct: 5 },
    classes: WARDEN_ONLY,
  }),
  entry('draught', {
    type: 'consumable',
    use: { kind: 'restore_hp', amount: 60 },
    maxStack: 999,
    price: 40,
    sellPrice: 10,
  }),
  entry('strong_draught', {
    type: 'consumable',
    use: { kind: 'restore_hp', amount: 200 },
    maxStack: 999,
    reqLevel: 8,
  }),
  entry('pelt', { type: 'material', maxStack: 999, sellPrice: 6 }),
  entry('silk', { type: 'material', maxStack: 999, sellPrice: 12 }),
  entry('token', { type: 'material', maxStack: 999, price: 0, sellPrice: 0 }),
];

export const SHOP_CATALOG: ItemCatalog = {
  ...TEST_ITEM_CATALOG,
  items: Object.fromEntries(entries.map((item) => [item.id, item])),
};

export function itemOf(name: string): ItemCatalogEntry {
  const item = SHOP_CATALOG.items[`item.${name}`];
  if (!item) throw new Error(`no fixture item ${name}`);
  return item;
}

export const WARDEN: Buyer = { classId: 'class.warden', level: 5, mainStat: 'patk' };
export const MAGE: Buyer = { classId: 'class.rune_mage', level: 5, mainStat: 'matk' };

export const offersOf = (...names: string[]): ShopOffer[] =>
  names.map((name) => ({ itemId: `item.${name}`, price: itemOf(name).price }));

/** Uuid-like id of a fixture instance. */
export const uid = (index: number): string =>
  `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;

/** A bag in slot order (null = hole) and worn pieces `{chest: 'vest'}`. */
export function bagOf(
  bag: readonly (readonly [string, number] | null)[],
  worn: Readonly<Record<string, string>> = {},
  currency = 386,
  bagSlots = 40,
): InventoryModel {
  const items: InventoryItemView[] = bag.flatMap((stack, index) =>
    stack
      ? [
          {
            slot: `bag:${index}`,
            instanceId: uid(index + 1),
            itemId: `item.${stack[0]}`,
            qty: stack[1],
          },
        ]
      : [],
  );
  Object.entries(worn).forEach(([slot, name], index) =>
    items.push({
      slot: `equip:${slot}`,
      instanceId: uid(900 + index),
      itemId: `item.${name}`,
      qty: 1,
    }),
  );
  const model = new InventoryModel();
  model.applyFull({ revision: 1, bagSlots, currency, items });
  return model;
}
