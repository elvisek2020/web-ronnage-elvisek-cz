/**
 * M5 (docs/milestones/M5.md §10.2): the drag & drop rules between item places. Pure.
 *
 * - bag → another bag place = `item_move` (the server moves, merges stacks or swaps);
 * - bag → paper-doll slot = `item_equip`, only onto the item's own slot (else no drop target);
 * - the figure column of the character window takes a bag item too (M4.14, `figureDrop` in
 *   ui/character-window/character-window-model.ts);
 * - paper doll → bag place = `item_unequip {toSlot}` (an occupied place: the server takes the first
 *   free one);
 * - paper doll → paper doll, onto the same place or outside = nothing.
 */
import type { ItemCatalogEntry } from '@ronnage/content-schema';
import { EQUIP_SLOTS, type EquipSlotName } from '@ronnage/protocol';
import { bagIndexOf, equipNameOf, type InventoryEntry } from './inventory-model';

export type DropIntent =
  | { kind: 'move'; from: string; to: string }
  | { kind: 'equip'; instanceId: string }
  | { kind: 'unequip'; slot: EquipSlotName; toSlot: string };

function isEquipSlot(name: string | null): name is EquipSlotName {
  return name !== null && (EQUIP_SLOTS as readonly string[]).includes(name);
}

/** The intent of dropping the item from place `from` onto place `to`, null = not a target. */
export function dropIntent(
  from: InventoryEntry,
  to: string,
  item: ItemCatalogEntry | undefined,
): DropIntent | null {
  if (from.slot === to) return null;
  const fromBag = bagIndexOf(from.slot) !== null;
  const toBag = bagIndexOf(to) !== null;
  const toEquip = equipNameOf(to);
  if (fromBag && toBag) return { kind: 'move', from: from.slot, to };
  if (fromBag && isEquipSlot(toEquip)) {
    return item?.slot === toEquip ? { kind: 'equip', instanceId: from.instanceId } : null;
  }
  const fromEquip = equipNameOf(from.slot);
  if (isEquipSlot(fromEquip) && toBag) return { kind: 'unequip', slot: fromEquip, toSlot: to };
  return null;
}
