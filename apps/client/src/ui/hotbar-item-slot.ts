/**
 * M4.10 (docs/milestones/M4.10.md §8.3, ADR 0036): usable items on the action bar. A slot holds an
 * item TEMPLATE (`{type: 'item', id}`); this pure model resolves what the slot shows and uses from
 * the own inventory (`InventoryModel.entries()`) and the item catalog: the icon, the total count in
 * the bag (equipped items never count), the first bag stack (lowest `bag:<n>`, the one `item_use`
 * consumes), the shared item cooldown sweep and whether the slot can be used now. The entry stays
 * on the bar when the bag holds none of it (the slot is greyed out). Kept out of `action-bar.ts`
 * (owned by the parallel M4.9 restyle), which only maps this view into its slot model.
 */
import type { ItemCatalog } from '@ronnage/content-schema';
import type { HotbarDraughtKind, HotbarItemEntry } from '@ronnage/protocol';
import { bestDraught } from '@ronnage/shared';
import { bagIndexOf, type InventoryEntry } from '../inventory/inventory-model';
import { catalogItem } from '../inventory/item-catalog';
import { rarityColor } from '../inventory/loot-model';
import { timerFraction, type Timer } from '../skills/skill-state';

/**
 * Key of the shared item cooldown in `ActionBarState.cooldowns` (skill ids never look like this),
 * so the HUD keeps re-rendering while it runs exactly like a skill cooldown.
 */
export const ITEM_COOLDOWN_KEY = 'item:use';

/** What the bar needs to draw item slots (refreshed on every inventory change). */
export interface ItemBarContext {
  /** Every occupied place of the own inventory (`InventoryModel.entries()`). */
  items: readonly InventoryEntry[];
  catalog: ItemCatalog | null;
}

/** The drawn state of one item slot. */
export interface ItemSlotView {
  itemId: string;
  /** `ITEM_ICONS` id for `itemIcon` (`junk` for an item the catalog does not know). */
  icon: string;
  /** i18n key of the name, null for an unknown item (the id is shown then). */
  nameKey: string | null;
  /** Rarity colour (`--rarity-color` of the slot). */
  color: string;
  /** Pieces in the bag (all stacks of the template; equipment never counts). */
  count: number;
  /** Instance `item_use` consumes: the first bag stack (lowest `bag:<n>`), null when none. */
  firstInstanceId: string | null;
  /** Cannot be used now: none left, own character dead, or the item is not usable. */
  disabled: boolean;
  /** Shared item cooldown (`balance.inventory.use_cooldown_s`), null when ready. */
  sweep: { fraction: number; seconds: number } | null;
}

/** True for an item with a `use` effect (draughts, tonics): only those may go on the bar. */
export function isUsableItem(catalog: ItemCatalog | null, itemId: string): boolean {
  if (!catalog) return false;
  return catalogItem(catalog, itemId)?.use != null;
}

/** The bar entry of an item, or null when it may not go on the bar (unknown or not usable). */
export function hotbarEntryOfItem(
  catalog: ItemCatalog | null,
  itemId: string,
): HotbarItemEntry | null {
  return isUsableItem(catalog, itemId) ? { type: 'item', id: itemId } : null;
}

/** The first bag stack of a template (lowest bag index), null when the bag holds none. */
export function firstStackOf(
  items: readonly InventoryEntry[],
  itemId: string,
): InventoryEntry | null {
  let best: InventoryEntry | null = null;
  let bestIndex = Number.POSITIVE_INFINITY;
  for (const entry of items) {
    if (entry.itemId !== itemId || entry.qty <= 0) continue;
    const index = bagIndexOf(entry.slot);
    if (index === null || index >= bestIndex) continue;
    best = entry;
    bestIndex = index;
  }
  return best;
}

/** Pieces of a template in the bag (sum of its stacks; equipped places never count). */
export function itemCountOf(items: readonly InventoryEntry[], itemId: string): number {
  let count = 0;
  for (const entry of items) {
    if (entry.itemId === itemId && bagIndexOf(entry.slot) !== null) count += Math.max(entry.qty, 0);
  }
  return count;
}

/** M4.18: the draught a bar entry `{type: 'draught'}` drinks now (or shows, greyed); null without a catalog. */
export function draughtItemId(
  kind: HotbarDraughtKind,
  context: ItemBarContext | null | undefined,
  level: number,
): string | null {
  if (!context?.catalog) return null;
  const { catalog, items } = context;
  const best = bestDraught(Object.values(catalog.items), kind, level, (id) =>
    itemCountOf(items, id),
  );
  return best?.item.id ?? null;
}

/** The view of an item slot at the render moment. */
export function itemSlotModel(
  itemId: string,
  context: ItemBarContext | null | undefined,
  cooldown: Timer | null,
  dead: boolean,
): ItemSlotView {
  const catalog = context?.catalog ?? null;
  const items = context?.items ?? [];
  const entry = catalog ? catalogItem(catalog, itemId) : undefined;
  const count = itemCountOf(items, itemId);
  const first = firstStackOf(items, itemId);
  const sweep =
    cooldown && cooldown.remainingMs > 0
      ? { fraction: timerFraction(cooldown), seconds: Math.ceil(cooldown.remainingMs / 1000) }
      : null;
  return {
    itemId,
    icon: entry?.icon ?? 'junk',
    nameKey: entry?.nameKey ?? null,
    color: rarityColor(catalog, entry?.rarity ?? 'common'),
    count,
    firstInstanceId: first?.instanceId ?? null,
    disabled: count === 0 || dead || entry?.use == null,
    sweep,
  };
}
