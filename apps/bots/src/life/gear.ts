/** M4.19: what a bot of the life does with its bag: a better piece, a draught. Pure. */
import type { Item } from '@ronnage/content-schema';
import type { InventoryItemView } from '@ronnage/protocol';

export type Bag = ReadonlyMap<string, InventoryItemView>;
type Items = Readonly<Record<string, Item>>;

const itemOf = (items: Items, id: string): Item | undefined =>
  Object.hasOwn(items, id) ? items[id] : undefined;

const mayWear = (item: Item, level: number, classId: string): boolean =>
  item.slot !== undefined &&
  item.req_level <= level &&
  (item.classes === undefined ||
    item.classes.length === 0 ||
    item.classes.some((id) => id === classId));

/** A piece in the bag that is worth more than the worn one of its slot (the price says how good it is). */
export function betterPiece(bag: Bag, items: Items, level: number, classId: string): string | null {
  for (const row of bag.values()) {
    const item = row.slot.startsWith('bag:') ? itemOf(items, row.itemId) : undefined;
    if (!item || !mayWear(item, level, classId)) continue;
    const worn = bag.get(`equip:${item.slot}`);
    if (item.price > (worn ? (itemOf(items, worn.itemId)?.price ?? 0) : 0)) return row.instanceId;
  }
  return null;
}

/** The weakest healing draught it carries and may drink. */
export function draught(bag: Bag, items: Items, level: number): string | null {
  let best: { id: string; price: number } | null = null;
  for (const row of bag.values()) {
    const item = row.slot.startsWith('bag:') ? itemOf(items, row.itemId) : undefined;
    if (item?.use?.kind !== 'restore_hp' || item.req_level > level) continue;
    if (!best || item.price < best.price) best = { id: row.instanceId, price: item.price };
  }
  return best?.id ?? null;
}
