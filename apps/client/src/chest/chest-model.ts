/**
 * M6.5 (ADR 0083, docs/modules/client-chest.md): both open chests as the server said them. Pure. They change only from `chest_open`
 * (both sides, never to an older revision) and `chest_delta` (exactly the next one); after a gap the server sends a fresh
 * `chest_open` by itself. Nothing is ever shown ahead of the answer.
 */
import type {
  ChestDeltaMessage,
  ChestKind,
  ChestOpenMessage,
  ChestSlotKeyString,
} from '@ronnage/protocol';
import type { InventoryEntry } from '../inventory/inventory-model';

export const chestSlotKey = (index: number): ChestSlotKeyString => `chest:${index}`;
export const chestIndexOf = (slot: string): number => Number(slot.slice('chest:'.length));

interface Side {
  slots: number;
  revision: number;
  currency: number;
  readonly items: Map<string, InventoryEntry>;
}

export class ChestModel {
  private sides: Record<ChestKind, Side> | null = null;
  /** From this level on things and money go into the shared chest. */
  sharedPutLevel = 1;

  get loaded(): boolean {
    return this.sides !== null;
  }

  open(message: ChestOpenMessage): void {
    const before = this.sides;
    const side = (kind: ChestKind): Side => {
      const known = before?.[kind];
      const { items, ...said } = message[kind];
      if (known && known.revision > said.revision) return known;
      return { ...said, items: new Map(items.map((item) => [item.slot, item])) };
    };
    this.sides = { own: side('own'), shared: side('shared') };
    this.sharedPutLevel = message.sharedPutLevel;
  }

  /** False = it is not the next change; a `chest_open` is on its way. */
  apply({ chest, revision, upserted, removed, currency }: ChestDeltaMessage): boolean {
    const side = this.sides?.[chest];
    if (revision !== (side?.revision ?? -2) + 1 || !side) return false;
    for (const slot of removed) side.items.delete(slot);
    for (const item of upserted) side.items.set(item.slot, item);
    side.revision = revision;
    side.currency = currency ?? side.currency;
    return true;
  }

  reset(): void {
    this.sides = null;
  }

  revision(kind: ChestKind): number {
    return this.sides?.[kind].revision ?? 0;
  }

  /** Places of the chest; things on higher ones can only be taken out. */
  slots(kind: ChestKind): number {
    return this.sides?.[kind].slots ?? 0;
  }

  /** Places to draw: also the higher ones something still lies on. */
  places(kind: ChestKind): number {
    return Math.max(
      this.slots(kind),
      ...this.entries(kind).map(({ slot }) => chestIndexOf(slot) + 1),
    );
  }

  currency(kind: ChestKind): number {
    return this.sides?.[kind].currency ?? 0;
  }

  at(kind: ChestKind, slot: string): InventoryEntry | undefined {
    return this.sides?.[kind].items.get(slot);
  }

  entries(kind: ChestKind): InventoryEntry[] {
    return [...(this.sides?.[kind].items.values() ?? [])];
  }
}
