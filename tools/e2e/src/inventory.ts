/**
 * Pure helpers of the M5 E2E scenario `loot` (docs/milestones/M5.md §3.3, §7): the client-side
 * inventory view built from `inventory` + `inventory_delta`, and drop selection.
 */
import type { InventoryDeltaMessage, InventoryItemView, LootStateView } from '@ronnage/protocol';
import { distance, type Point } from './movement';

/** The own inventory as the E2E client tracks it. */
export interface InventoryView {
  revision: number;
  bagSlots: number;
  currency: number;
  items: InventoryItemView[];
}

/** Bag places by index, then the paper doll in protocol order (stable comparisons). */
const EQUIP_ORDER = ['right_hand', 'left_hand', 'head', 'chest', 'legs', 'hands', 'feet'];
function slotRank(slot: string): number {
  if (slot.startsWith('bag:')) return Number(slot.slice(4));
  const index = EQUIP_ORDER.indexOf(slot.slice('equip:'.length));
  return 1000 + (index < 0 ? 99 : index);
}

export function sortedItems(items: readonly InventoryItemView[]): InventoryItemView[] {
  return [...items].sort((a, b) => slotRank(a.slot) - slotRank(b.slot));
}

/**
 * Applies one delta to `view` (unchanged). Returns the new view, or a description of the problem
 * when the revision does not follow (`delta.revision !== view.revision + 1`; the server never
 * skips revisions for a live connection, so a gap is a bug).
 */
export function applyInventoryDelta(
  view: InventoryView,
  delta: InventoryDeltaMessage,
): InventoryView | string {
  if (delta.revision !== view.revision + 1) {
    return `delta r${delta.revision} (${delta.reason}) after r${view.revision}`;
  }
  const bySlot = new Map(view.items.map((item) => [item.slot, { ...item }]));
  for (const slot of delta.removed) bySlot.delete(slot);
  for (const item of delta.upserted) bySlot.set(item.slot, { ...item });
  return {
    revision: delta.revision,
    bagSlots: view.bagSlots,
    currency: delta.currency ?? view.currency,
    items: sortedItems([...bySlot.values()]),
  };
}

/** Item in `slot`, or undefined. */
export function itemAt(view: InventoryView, slot: string): InventoryItemView | undefined {
  return view.items.find((item) => item.slot === slot);
}

/** Total quantity of `itemId` (all stacks). */
export function quantityOf(view: InventoryView, itemId: string): number {
  return view.items.reduce((sum, item) => sum + (item.itemId === itemId ? item.qty : 0), 0);
}

/** Canonical form for comparing two views (revision, money, items by slot). */
export function inventoryFingerprint(view: InventoryView): string {
  return JSON.stringify({
    revision: view.revision,
    currency: view.currency,
    items: sortedItems(view.items).map(({ slot, instanceId, itemId, qty }) => ({
      slot,
      instanceId,
      itemId,
      qty,
    })),
  });
}

/**
 * Drops `ownerId` may pick up now (its own protected drops) that lie within `radius` of `near`
 * and were not seen before, nearest first. Pure.
 */
export function ownedDropsNear(
  drops: readonly LootStateView[],
  ownerId: number,
  near: Point,
  radius: number,
  seen: ReadonlySet<number> = new Set(),
): LootStateView[] {
  return drops
    .filter((drop) => drop.ownerId === ownerId && !seen.has(drop.id))
    .filter((drop) => distance(drop, near) <= radius)
    .sort((a, b) => distance(a, near) - distance(b, near) || a.id - b.id);
}
