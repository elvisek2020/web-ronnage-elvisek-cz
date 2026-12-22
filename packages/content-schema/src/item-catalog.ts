/**
 * M5 (docs/milestones/M5.md §5.4): the item catalog the client build bakes in as
 * `__ITEM_CATALOG__` (apps/client/vite.config.ts): item names, icons, slots, stats, class and level
 * requirements for the inventory panel, tooltips and loot labels, plus the rarity colours, the
 * currency texts and the bag size. Presentation data only: the server decides everything from the
 * full bundle. Pure, no I/O.
 */
import type { EquipSlot, Item, ItemIcon, ItemStats, ItemType, Rarity } from './schemas';

export interface ItemCatalogEntry {
  id: string;
  nameKey: string;
  descriptionKey: string | null;
  type: ItemType;
  /** Equipment slot (weapon/armor), null otherwise. */
  slot: EquipSlot | null;
  rarity: Rarity;
  icon: ItemIcon;
  /** 3D model asset id in the hand when equipped (render catalog `gear`), null = none. */
  visual: string | null;
  /** Classes that may equip it; null = every class. */
  classes: string[] | null;
  reqLevel: number;
  /** Bonuses when equipped (`ItemStats` field names), null for non-equipment. */
  stats: ItemStats | null;
  use: { kind: 'restore_hp' | 'restore_mp'; amount: number } | null;
  /** 1 for equipment, `balance.inventory.max_stack` for stackables. */
  maxStack: number;
  price: number;
}

export interface ItemCatalog {
  /** Keyed by item id, sorted for a deterministic build. */
  items: Record<string, ItemCatalogEntry>;
  currency: {
    /** `balance.currency.id`; ground loot of the currency carries it as `itemId`. */
    id: string;
    nameKey: string;
    /** ICU plural text with `{count}` (`<currency name_key minus .name>.amount`). */
    amountKey: string;
  };
  rarityColors: Record<Rarity, string>;
  rareMobColor: string;
  /** M5.1: nameplate colour of invasion mobs (`balance.ui.event_mob_color`, else `rareMobColor`). */
  eventMobColor: string;
  bagSlots: number;
  useCooldownS: number;
}

/** The parts of a content bundle `itemCatalogOf` reads. */
export interface ItemCatalogSource {
  items: Record<string, Item>;
  balance: {
    currency: { id: string; name_key: string };
    inventory: { slots: number; max_stack: number; use_cooldown_s: number };
    ui: {
      rarity_colors: Record<Rarity, string>;
      rare_mob_color: string;
      event_mob_color?: string | undefined;
    };
  };
}

/** `currency.gold.name` -> `currency.gold.amount` (the plural amount text next to the name). */
export function currencyAmountKey(nameKey: string): string {
  return nameKey.endsWith('.name') ? `${nameKey.slice(0, -'.name'.length)}.amount` : nameKey;
}

function entryOf(item: Item, maxStack: number): ItemCatalogEntry {
  return {
    id: item.id,
    nameKey: item.name_key,
    descriptionKey: item.description_key ?? null,
    type: item.type,
    slot: item.slot ?? null,
    rarity: item.rarity,
    icon: item.icon,
    visual: item.visual ?? null,
    classes: item.classes ? [...item.classes] : null,
    reqLevel: item.req_level,
    stats: item.stats ? { ...item.stats } : null,
    use: item.use ? { kind: item.use.kind, amount: item.use.amount } : null,
    maxStack: item.stackable ? maxStack : 1,
    price: item.price,
  };
}

/** Builds the catalog from a (validated) bundle. */
export function itemCatalogOf(bundle: ItemCatalogSource): ItemCatalog {
  const { balance } = bundle;
  const items: Record<string, ItemCatalogEntry> = {};
  for (const id of Object.keys(bundle.items).sort()) {
    const item = bundle.items[id];
    if (item) items[id] = entryOf(item, balance.inventory.max_stack);
  }
  return {
    items,
    currency: {
      id: balance.currency.id,
      nameKey: balance.currency.name_key,
      amountKey: currencyAmountKey(balance.currency.name_key),
    },
    rarityColors: { ...balance.ui.rarity_colors },
    rareMobColor: balance.ui.rare_mob_color,
    eventMobColor: balance.ui.event_mob_color ?? balance.ui.rare_mob_color,
    bagSlots: balance.inventory.slots,
    useCooldownS: balance.inventory.use_cooldown_s,
  };
}
