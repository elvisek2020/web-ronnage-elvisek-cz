/**
 * M6.5 (docs/modules/client-chest.md): what the window of the chests works out itself: what the two quick buttons take, how much
 * still fits, what a search finds. Pure; the server decides every move (`packages/sim/src/modules/chest/plan.ts`).
 */
import type { ItemCatalog, ItemCatalogEntry } from '@ronnage/content-schema';
import { CHEST_LIMITS } from '@ronnage/protocol';
import { isJunk } from '@ronnage/shared';
import { searchKey } from '../admin/admin-model';
import type { InventoryEntry } from '../inventory/inventory-model';
import { catalogItem } from '../inventory/item-catalog';
import type { NeededItems } from '../npc/contracts';

export interface Portion {
  readonly instanceId: string;
  readonly qty: number;
}

/** Half of a stack, at least one piece. */
export const halfOf = (qty: number): number => Math.max(1, Math.floor(qty / 2));

const indexOf = ({ slot }: InventoryEntry): number => Number(slot.slice(slot.indexOf(':') + 1));
export const inOrder = (entries: readonly InventoryEntry[]): InventoryEntry[] =>
  [...entries].sort((a, b) => indexOf(a) - indexOf(b));

/** One side of a move as far as room matters. */
export interface Shelf {
  readonly slots: number;
  readonly entries: readonly InventoryEntry[];
}

/** Free pieces per item and free places of a shelf; `take` books a portion when all of it fits. */
class Room {
  private free: number;
  private readonly spare = new Map<string, number>();

  constructor(
    { slots, entries }: Shelf,
    private readonly catalog: ItemCatalog,
  ) {
    const inside = entries.filter((entry) => indexOf(entry) < slots);
    this.free = slots - inside.length;
    for (const { itemId, qty } of inside) this.add(itemId, this.maxOf(itemId) - qty);
  }

  private maxOf(itemId: string): number {
    return catalogItem(this.catalog, itemId)?.maxStack ?? 1;
  }

  private add(itemId: string, pieces: number): void {
    this.spare.set(itemId, (this.spare.get(itemId) ?? 0) + Math.max(0, pieces));
  }

  of(itemId: string): number {
    return (this.spare.get(itemId) ?? 0) + this.free * this.maxOf(itemId);
  }

  take({ itemId }: InventoryEntry, qty: number): boolean {
    const over = qty - (this.spare.get(itemId) ?? 0);
    if (over > 0 && this.free === 0) return false;
    if (over > 0) {
      this.free -= 1;
      this.add(itemId, this.maxOf(itemId));
    }
    this.spare.set(itemId, (this.spare.get(itemId) ?? 0) - qty);
    return true;
  }
}

/** Pieces of an item a shelf can still take. */
export const roomFor = (shelf: Shelf, itemId: string, catalog: ItemCatalog): number =>
  new Room(shelf, catalog).of(itemId);

/** The portions of things that still lie on the one side and fit on the other, in their order; the server takes a batch whole or not at all. */
export function fitting(
  lines: readonly Portion[],
  from: readonly InventoryEntry[],
  to: Shelf,
  catalog: ItemCatalog,
): Portion[] {
  const held = new Map(from.map((entry) => [entry.instanceId, entry]));
  const room = new Room(to, catalog);
  return lines.flatMap(({ instanceId, qty: asked }) => {
    const entry = held.get(instanceId);
    if (!entry) return [];
    const qty = Math.min(asked, entry.qty);
    return room.take(entry, qty) ? [{ instanceId, qty }] : [];
  });
}

export type QuickPick = 'materials' | 'stacks';

/**
 * What „Uložit suroviny“ and „Doplnit hromádky“ take out of the bag. What running quests still want stays: kept back from the
 * first stacks, like in the sale list. `lines` = what fits into the chest, `left` = things that would go but have no place.
 */
export function quickPick(
  kind: QuickPick,
  bag: readonly InventoryEntry[],
  chest: Shelf,
  { catalog, needed }: { catalog: ItemCatalog; needed: NeededItems },
): { lines: Portion[]; left: number } {
  const there = new Set(chest.entries.map(({ itemId }) => itemId));
  const wants = (item: ItemCatalogEntry) =>
    kind === 'materials' ? isJunk(item) : item.maxStack > 1 && there.has(item.id);
  const kept = new Map<string, number>();
  const room = new Room(chest, catalog);
  const lines: Portion[] = [];
  let left = 0;
  for (const entry of inOrder(bag)) {
    const { itemId, instanceId } = entry;
    const item = catalogItem(catalog, itemId);
    if (!item || !wants(item)) continue;
    const wanted =
      needed.questFor(itemId) === null
        ? 0
        : (needed.pieces?.(itemId) ?? Number.POSITIVE_INFINITY) - (kept.get(itemId) ?? 0);
    const keep = Math.min(entry.qty, Math.max(0, wanted));
    kept.set(itemId, (kept.get(itemId) ?? 0) + keep);
    const qty = entry.qty - keep;
    if (qty === 0) continue;
    if (lines.length < CHEST_LIMITS.maxLines && room.take(entry, qty)) {
      lines.push({ instanceId, qty });
    } else left += 1;
  }
  return { lines, left };
}

/** Finds things by words of their name, kind or rarity, without diacritics; null = nothing is searched. */
export function finder(
  query: string,
  catalog: ItemCatalog,
  wordsOf: (item: ItemCatalogEntry) => readonly string[],
): ((itemId: string) => boolean) | null {
  const parts = searchKey(query).split(/\s+/u).filter(Boolean);
  if (parts.length === 0) return null;
  const known = new Map<string, boolean>();
  return (itemId) => {
    let hit = known.get(itemId);
    if (hit === undefined) {
      const item = catalogItem(catalog, itemId);
      const text = searchKey(item ? wordsOf(item).join(' ') : itemId);
      known.set(itemId, (hit = parts.every((part) => text.includes(part))));
    }
    return hit;
  };
}
