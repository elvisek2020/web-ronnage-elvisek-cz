/**
 * M5 (docs/milestones/M5.md §3.2, §10.1, §10.6): the inventory and loot intents. Every message is
 * validated by `ZoneConnection.send` (protocol schema) and decided by the server; the client view
 * changes only when the answer (`inventory_delta`, `inventory_rejected`) arrives.
 *
 * - `equip` / `unequip` / `move` / `destroy` / `use` mark the inventory model busy; while it is
 *   busy (one request at a time, like the server's one pending mutation per character) further
 *   requests are not sent. They also share the server's budget `INVENTORY_MUTATION_RATE_LIMIT`
 *   (a mirrored token bucket): a request beyond it is not sent, so the server never drops one and
 *   leaves the model busy until its timeout.
 * - `pickupAt(entityId)` / `pickupNearest()` carry a `seq` from the shared movement intent counter
 *   (`util/intents.ts` `nextMoveSeq`, owned by the app like `attack`): when the drop is out of reach
 *   the server walks the character there first and its approach `path` echoes this `seq`.
 *   These are the hooks of the M4.8 right-click `interact` (docs/modules/client-inventory.md).
 */
import {
  type ClientMessage,
  type ClientMessageType,
  type EquipSlotName,
  INVENTORY_MUTATION_RATE_LIMIT,
} from '@ronnage/protocol';
import type { InventoryModel } from './inventory-model';

/** `ZoneConnection.send` (false = invalid payload or no room). */
export type InventorySend = <K extends ClientMessageType>(
  type: K,
  payload: ClientMessage<K>,
) => boolean;

/**
 * The app's movement intent counter: `next()` takes over from the steering keys and returns the
 * next `seq` (not yet committed); `commit(seq)` makes it the newest intent after a successful send
 * (the approach `path` with that `seq` is then followed).
 */
export interface MoveIntentSource {
  next(): number | null;
  commit(seq: number): void;
}

export interface InventoryNetOptions {
  send: InventorySend;
  model: InventoryModel;
  movement: MoveIntentSource;
  /** Monotonic ms (busy timeout); defaults to `performance.now()`. */
  now?: () => number;
}

export class InventoryNet {
  private readonly now: () => number;
  /** Mirror of the server's shared bag / equipment budget (token bucket). */
  private tokens: number = INVENTORY_MUTATION_RATE_LIMIT.burst;
  private tokensAtMs: number | null = null;

  constructor(private readonly options: InventoryNetOptions) {
    this.now = options.now ?? (() => performance.now());
  }

  /** True while an inventory request waits for its answer. */
  get busy(): boolean {
    return this.options.model.isBusy(this.now());
  }

  equip(instanceId: string): boolean {
    return this.request('item_equip', { instanceId });
  }

  unequip(slot: EquipSlotName, toSlot?: string): boolean {
    return this.request('item_unequip', toSlot === undefined ? { slot } : { slot, toSlot });
  }

  move(from: string, to: string): boolean {
    if (from === to) return false;
    return this.request('item_move', { from, to });
  }

  destroy(instanceId: string): boolean {
    return this.request('item_destroy', { instanceId });
  }

  use(instanceId: string): boolean {
    return this.request('item_use', { instanceId });
  }

  /** Pick up one ground drop (walks there first when needed). */
  pickupAt(entityId: number): boolean {
    if (!Number.isSafeInteger(entityId) || entityId < 0) return false;
    return this.withSeq((seq) => this.options.send('loot_pickup', { lootId: entityId, seq }));
  }

  /** Pick up the nearest pickable drop (key `G`). */
  pickupNearest(): boolean {
    return this.withSeq((seq) => this.options.send('loot_pickup_nearest', { seq }));
  }

  private withSeq(send: (seq: number) => boolean): boolean {
    const seq = this.options.movement.next();
    if (seq === null || !send(seq)) return false;
    this.options.movement.commit(seq);
    return true;
  }

  private request<K extends ClientMessageType>(type: K, payload: ClientMessage<K>): boolean {
    const { model } = this.options;
    const now = this.now();
    if (!model.loaded || model.isBusy(now)) return false;
    const { perSecond, burst } = INVENTORY_MUTATION_RATE_LIMIT;
    if (this.tokensAtMs !== null) {
      this.tokens = Math.min(burst, this.tokens + ((now - this.tokensAtMs) * perSecond) / 1000);
    }
    this.tokensAtMs = now;
    // A small margin below the server's bucket (timers on both sides differ slightly).
    if (this.tokens < 1.05) return false;
    if (!this.options.send(type, payload)) return false;
    this.tokens -= 1;
    model.markBusy(now);
    return true;
  }
}
