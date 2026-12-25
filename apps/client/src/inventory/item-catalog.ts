/**
 * M5 (docs/milestones/M5.md §5.4, §9): the item catalog baked into the build (`__ITEM_CATALOG__`,
 * vite.config.ts): names, icons, slots, stats, class/level rules, rarity colours, currency texts,
 * bag size. Presentation only (the server decides).
 *
 * Tests never call `bakedItemCatalog()` (the Vite define does not exist under Vitest): pass a
 * catalog explicitly (`TEST_ITEM_CATALOG` below or an own fixture).
 */
import type { ItemCatalog, ItemCatalogEntry } from '@ronnage/content-schema';

/** The baked catalog, null when the build has none (older bundle) or outside a Vite build. */
export function bakedItemCatalog(): ItemCatalog | null {
  return typeof __ITEM_CATALOG__ === 'undefined' ? null : __ITEM_CATALOG__;
}

/** The entry of an item id, undefined for unknown ids (and the currency id). */
export function catalogItem(catalog: ItemCatalog, itemId: string): ItemCatalogEntry | undefined {
  return Object.hasOwn(catalog.items, itemId) ? catalog.items[itemId] : undefined;
}

/** Small fixture for client unit tests (numbers as in content/balance.yaml at design time). */
export const TEST_ITEM_CATALOG: ItemCatalog = {
  items: {
    'item.test_club': {
      id: 'item.test_club',
      nameKey: 'item.test_club.name',
      descriptionKey: null,
      type: 'weapon',
      slot: 'right_hand',
      rarity: 'uncommon',
      icon: 'cudgel',
      visual: 'asset.weapon_cudgel',
      classes: ['class.warden'],
      reqLevel: 2,
      stats: { patk: 8 },
      use: null,
      maxStack: 1,
      price: 100,
      sellPrice: 20,
    },
    'item.test_cap': {
      id: 'item.test_cap',
      nameKey: 'item.test_cap.name',
      descriptionKey: null,
      type: 'armor',
      slot: 'head',
      rarity: 'common',
      icon: 'helmet',
      visual: null,
      classes: null,
      reqLevel: 1,
      stats: { pdef: 2 },
      use: null,
      maxStack: 1,
      price: 10,
      sellPrice: 2,
    },
    'item.test_draught': {
      id: 'item.test_draught',
      nameKey: 'item.test_draught.name',
      descriptionKey: null,
      type: 'consumable',
      slot: null,
      rarity: 'common',
      icon: 'potion_red',
      visual: null,
      classes: null,
      reqLevel: 1,
      stats: null,
      use: { kind: 'restore_hp', amount: 60 },
      maxStack: 999,
      price: 40,
      sellPrice: 10,
    },
  },
  currency: {
    id: 'currency.gold',
    nameKey: 'currency.gold.name',
    amountKey: 'currency.gold.amount',
  },
  rarityColors: { common: '#d9d4c7', uncommon: '#62c556', rare: '#4f95e8', epic: '#b06ae6' },
  rareMobColor: '#e8c04a',
  eventMobColor: '#e0703a',
  bagSlots: 40,
  useCooldownS: 10,
  // M4.10: as content/balance.yaml (loot) and balance.ui.loot_label_radius_m.
  loot: {
    protectS: 10,
    despawnS: 15,
    expiryWarningS: 5,
    autoPickupRadiusM: 3.5,
    nearestRadiusM: 12,
    labelRadiusM: 6,
  },
};

/**
 * Display name of an item id or the currency id (translated); unknown ids (older build, GM typo)
 * show as the raw id.
 */
export function itemDisplayName(
  catalog: ItemCatalog | null,
  itemId: string,
  t: (key: string, params?: Record<string, string | number>) => string,
): string {
  if (!catalog) return itemId;
  if (itemId === catalog.currency.id) return t(catalog.currency.nameKey);
  const entry = catalogItem(catalog, itemId);
  return entry ? t(entry.nameKey) : itemId;
}

/** `currency.gold.amount` text of an amount ("12 zlaťáků"); the plain number without a catalog. */
export function currencyAmountText(
  catalog: ItemCatalog | null,
  amount: number,
  t: (key: string, params?: Record<string, string | number>) => string,
): string {
  return catalog ? t(catalog.currency.amountKey, { count: amount }) : String(amount);
}
