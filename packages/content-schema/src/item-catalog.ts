/**
 * M5 (docs/milestones/M5.md §5.4): the item catalog the client build bakes in as
 * `__ITEM_CATALOG__` (apps/client/vite.config.ts): item names, icons, slots, stats, class and level
 * requirements for the inventory panel, tooltips and loot labels, plus the rarity colours, the
 * currency texts and the bag size. Presentation data only: the server decides everything from the
 * full bundle. Pure, no I/O.
 */
import type { ShopRules } from './npcs';
import type {
  DraughtKind,
  EquipSlot,
  Item,
  ItemIcon,
  ItemStats,
  ItemType,
  Rarity,
} from './schemas';
import { sellUnitPrice } from './shop-prices';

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
  /** M6.5: family an armour piece is drawn as (`visuals.wardrobe`), absent = none. */
  look?: string;
  /** P2: in this colour instead of its own (`#rrggbb`), absent = as painted. */
  dye?: string;
  /** Classes that may equip it; null = every class. */
  classes: string[] | null;
  reqLevel: number;
  /** Bonuses when equipped (`ItemStats` field names), null for non-equipment. */
  stats: ItemStats | null;
  use: { kind: 'restore_hp' | 'restore_mp'; amount: number } | null;
  /** M4.18: kind of draught for the bar entry `{type: 'draught'}`, absent = none. */
  draught?: DraughtKind;
  /** 1 for equipment, `balance.inventory.max_stack` for stackables. */
  maxStack: number;
  price: number;
  /** M6: what any shop pays for one piece (`sellUnitPrice`), 0 = unsellable. */
  sellPrice: number;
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
  /**
   * M4.10 (docs/milestones/M4.10.md §6): ground loot timings and radii for the drop markers
   * (`balance.loot`, `balance.ui.loot_label_radius_m`). Presentation only.
   */
  loot: {
    protectS: number;
    despawnS: number;
    expiryWarningS: number;
    autoPickupRadiusM: number;
    /** How far the pickup key looks for the nearest drop. */
    nearestRadiusM: number;
    labelRadiusM: number;
  };
}

/** The parts of a content bundle `itemCatalogOf` reads. */
export interface ItemCatalogSource {
  items: Record<string, Item>;
  balance: {
    currency: { id: string; name_key: string };
    inventory: { slots: number; max_stack: number; use_cooldown_s: number };
    loot: {
      protect_s: number;
      despawn_s: number;
      expiry_warning_s: number;
      auto_pickup_radius_m: number;
      nearest_radius_m: number;
    };
    /** M6: sale prices. */
    shop: Pick<ShopRules, 'sell_factor'>;
    ui: {
      rarity_colors: Record<Rarity, string>;
      rare_mob_color: string;
      event_mob_color?: string | undefined;
      loot_label_radius_m: number;
    };
  };
}

/** `currency.gold.name` -> `currency.gold.amount` (the plural amount text next to the name). */
export function currencyAmountKey(nameKey: string): string {
  return nameKey.endsWith('.name') ? `${nameKey.slice(0, -'.name'.length)}.amount` : nameKey;
}

function entryOf(
  item: Item,
  maxStack: number,
  shop: Pick<ShopRules, 'sell_factor'>,
): ItemCatalogEntry {
  return {
    id: item.id,
    nameKey: item.name_key,
    descriptionKey: item.description_key ?? null,
    type: item.type,
    slot: item.slot ?? null,
    rarity: item.rarity,
    icon: item.icon,
    visual: item.visual ?? null,
    ...(item.look ? { look: item.look } : {}),
    ...(item.dye ? { dye: item.dye } : {}),
    classes: item.classes ? [...item.classes] : null,
    reqLevel: item.req_level,
    stats: item.stats ? { ...item.stats } : null,
    use: item.use ? { kind: item.use.kind, amount: item.use.amount } : null,
    ...(item.draught ? { draught: item.draught } : {}),
    maxStack: item.stackable ? maxStack : 1,
    price: item.price,
    sellPrice: sellUnitPrice(item, shop),
  };
}

/** Builds the catalog from a (validated) bundle. */
export function itemCatalogOf(bundle: ItemCatalogSource): ItemCatalog {
  const { balance } = bundle;
  const items: Record<string, ItemCatalogEntry> = {};
  for (const id of Object.keys(bundle.items).sort()) {
    const item = bundle.items[id];
    if (item) items[id] = entryOf(item, balance.inventory.max_stack, balance.shop);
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
    loot: {
      protectS: balance.loot.protect_s,
      despawnS: balance.loot.despawn_s,
      expiryWarningS: balance.loot.expiry_warning_s,
      autoPickupRadiusM: balance.loot.auto_pickup_radius_m,
      nearestRadiusM: balance.loot.nearest_radius_m,
      labelRadiusM: balance.ui.loot_label_radius_m,
    },
  };
}
