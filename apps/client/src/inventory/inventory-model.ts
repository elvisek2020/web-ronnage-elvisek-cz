/**
 * M5 (docs/milestones/M5.md §3.3, §10.1): the client's view of the own inventory. Pure (no DOM,
 * no timers; the caller passes `nowMs`). It changes ONLY from the server's `inventory` (full,
 * replaces everything) and `inventory_delta` (one committed DB transaction) – there is no
 * optimistic state (ADR 0027).
 *
 * Revisions: a delta must carry `known + 1`. Anything else is kept out (`gap` / `stale`): the
 * server never skips revisions for a live connection, so a gap is a bug; the client asks for
 * nothing and waits for the next full `inventory` (the controller logs the gap into the
 * diagnostics buffer, so a bug report carries it). Before the first full message every delta is
 * ignored.
 *
 * Busy flag: set when an `item_*` intent was sent, cleared by the next delta, full message or
 * rejection – or after `BUSY_TIMEOUT_MS` (a rate-limited message gets no answer). While busy the
 * panel disables further actions.
 */
import type {
  EquipSlotName,
  InventoryDeltaMessage,
  InventoryItemView,
  InventoryMessage,
} from '@ronnage/protocol';

/** A request without an answer stops blocking the panel after this long (ms). */
export const BUSY_TIMEOUT_MS = 4_000;

export type DeltaOutcome = 'applied' | 'gap' | 'stale' | 'not_loaded';

/** One place with its content (`slot` = `bag:<n>` / `equip:<slot>`). */
export type InventoryEntry = Readonly<InventoryItemView>;

export function bagSlotKey(index: number): string {
  return `bag:${index}`;
}

export function equipSlotKey(slot: EquipSlotName): string {
  return `equip:${slot}`;
}

/** Bag index of a `bag:<n>` key, null otherwise. */
export function bagIndexOf(slot: string): number | null {
  const match = /^bag:(0|[1-9][0-9]*)$/.exec(slot);
  return match?.[1] === undefined ? null : Number(match[1]);
}

/** Paper-doll slot of an `equip:<slot>` key, null otherwise (no validation of the name). */
export function equipNameOf(slot: string): string | null {
  return slot.startsWith('equip:') ? slot.slice('equip:'.length) : null;
}

export class InventoryModel {
  private items = new Map<string, InventoryEntry>();
  private revisionValue: number | null = null;
  private bagSlotsValue = 0;
  private currencyValue = 0;
  private pendingSinceMs: number | null = null;
  private readonly listeners = new Set<() => void>();

  /** Revision of the last full message or applied delta; null before the first `inventory`. */
  get revision(): number | null {
    return this.revisionValue;
  }

  get loaded(): boolean {
    return this.revisionValue !== null;
  }

  get bagSlots(): number {
    return this.bagSlotsValue;
  }

  get currency(): number {
    return this.currencyValue;
  }

  /** Occupied bag places. */
  get usedBagSlots(): number {
    let used = 0;
    for (const slot of this.items.keys()) if (bagIndexOf(slot) !== null) used += 1;
    return used;
  }

  /** The full message: replaces everything (also clears the busy flag). */
  applyFull(message: InventoryMessage): void {
    this.items = new Map(message.items.map((item) => [item.slot, { ...item }]));
    this.revisionValue = message.revision;
    this.bagSlotsValue = message.bagSlots;
    this.currencyValue = message.currency;
    this.pendingSinceMs = null;
    this.emit();
  }

  /** One committed change; only `revision === known + 1` applies (see the file comment). */
  applyDelta(message: InventoryDeltaMessage): DeltaOutcome {
    if (this.revisionValue === null) return 'not_loaded';
    // Any answer ends the wait (also one the view keeps out).
    this.pendingSinceMs = null;
    if (message.revision <= this.revisionValue) {
      this.emit();
      return 'stale';
    }
    if (message.revision !== this.revisionValue + 1) {
      this.emit();
      return 'gap';
    }
    for (const slot of message.removed) this.items.delete(slot);
    for (const item of message.upserted) this.items.set(item.slot, { ...item });
    if (message.currency !== undefined) this.currencyValue = message.currency;
    this.revisionValue = message.revision;
    this.emit();
    return 'applied';
  }

  /** A request was sent: the panel waits for its answer. */
  markBusy(nowMs: number): void {
    this.pendingSinceMs = nowMs;
    this.emit();
  }

  /** The request was refused (`inventory_rejected`). */
  clearBusy(): void {
    if (this.pendingSinceMs === null) return;
    this.pendingSinceMs = null;
    this.emit();
  }

  isBusy(nowMs: number): boolean {
    return this.pendingSinceMs !== null && nowMs - this.pendingSinceMs < BUSY_TIMEOUT_MS;
  }

  /** Forget everything (new room: the next full `inventory` follows `self`). */
  reset(): void {
    this.items.clear();
    this.revisionValue = null;
    this.bagSlotsValue = 0;
    this.currencyValue = 0;
    this.pendingSinceMs = null;
    this.emit();
  }

  at(slot: string): InventoryEntry | undefined {
    return this.items.get(slot);
  }

  equipped(slot: EquipSlotName): InventoryEntry | undefined {
    return this.items.get(equipSlotKey(slot));
  }

  byInstance(instanceId: string): InventoryEntry | undefined {
    for (const item of this.items.values()) if (item.instanceId === instanceId) return item;
    return undefined;
  }

  /** Every occupied place (bag and paper doll), in no particular order. */
  entries(): InventoryEntry[] {
    return [...this.items.values()];
  }

  /** The lowest empty bag place, null when the bag is full. */
  firstFreeBagSlot(): string | null {
    for (let index = 0; index < this.bagSlotsValue; index += 1) {
      const slot = bagSlotKey(index);
      if (!this.items.has(slot)) return slot;
    }
    return null;
  }

  /** Plain copy of the current places (journal lines compare before/after). */
  snapshot(): ReadonlyMap<string, InventoryEntry> {
    return new Map(this.items);
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}
