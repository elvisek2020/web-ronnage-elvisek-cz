/**
 * Looting bots (docs/milestones/M5.md §7): with `--loot` (needs `--attack`) a bot sends
 * `loot_pickup_nearest` after each of its kills, at most once per second and a few times per kill
 * (a kill may drop several things; each pickup takes one), until the server answers
 * `nothing_nearby` / `inventory_full`. Walking pauses while a pickup waits for its answer (a new
 * `move_to` would cancel the approach). The bot also tracks its inventory revision from
 * `inventory` / `inventory_delta`: a gap is always a server bug and fails the run. A pure state
 * machine like WalkController (time as `nowMs`).
 */
import type { InventoryDeltaMessage } from '@ronnage/protocol';

export const LOOT_TIMING = {
  /** First pickup after a kill (the drop appears in the death tick; give the corpse a moment). */
  firstDelayMs: 600,
  /** Between two pickups (M5.md §7: 1/s at most; the server allows 4/s). */
  intervalMs: 1_000,
  /** Pickups per kill at most. */
  attemptsPerKill: 4,
  /** A pickup without `inventory_delta loot` or `loot_rejected` for this long counts as lost. */
  answerTimeoutMs: 5_000,
} as const;

/** Rejections after which further pickups for the same kill are pointless. */
const STOP_REASONS = new Set(['nothing_nearby', 'inventory_full', 'dead']);

export interface LootCounters {
  /** `loot_pickup_nearest` messages sent. */
  sent: number;
  /** `inventory_delta` with reason `loot` (one per picked-up drop). */
  picked: number;
  /** Items (pieces) and money gained through those deltas. */
  items: number;
  currency: number;
  /** `loot_rejected` by reason (`nothing_nearby` is normal). */
  rejected: Record<string, number>;
  /** `inventory_rejected` by reason (bots never send inventory actions: should stay empty). */
  inventoryRejected: Record<string, number>;
  /** Pickups without any answer within `answerTimeoutMs`. */
  unanswered: number;
  /** Full `inventory` messages and deltas received. */
  inventories: number;
  deltas: number;
  /** Revision gaps (`delta.revision !== known + 1`): always a bug. */
  gaps: number;
}

export function emptyLootCounters(): LootCounters {
  return {
    sent: 0,
    picked: 0,
    items: 0,
    currency: 0,
    rejected: {},
    inventoryRejected: {},
    unanswered: 0,
    inventories: 0,
    deltas: 0,
    gaps: 0,
  };
}

/** Adds `from` into `into` (summary). */
export function addLootCounters(into: LootCounters, from: LootCounters): void {
  into.sent += from.sent;
  into.picked += from.picked;
  into.items += from.items;
  into.currency += from.currency;
  into.unanswered += from.unanswered;
  into.inventories += from.inventories;
  into.deltas += from.deltas;
  into.gaps += from.gaps;
  for (const [reason, count] of Object.entries(from.rejected)) {
    into.rejected[reason] = (into.rejected[reason] ?? 0) + count;
  }
  for (const [reason, count] of Object.entries(from.inventoryRejected)) {
    into.inventoryRejected[reason] = (into.inventoryRejected[reason] ?? 0) + count;
  }
}

export class LootController {
  readonly counters: LootCounters = emptyLootCounters();
  private attemptsLeft = 0;
  private nextMs = 0;
  private awaitingSinceMs: number | null = null;
  private revision: number | null = null;

  /** `enabled` = `--loot`; `currencyId` (`balance.currency.id`) tells money from items in `gained`. */
  constructor(
    private readonly enabled: boolean,
    private readonly currencyId = 'currency.gold',
  ) {}

  /** True while a pickup waits for its answer (walking must pause). */
  get busy(): boolean {
    return this.awaitingSinceMs !== null;
  }

  /** The bot killed a mob: schedule pickups. */
  onKill(nowMs: number): void {
    if (!this.enabled) return;
    this.attemptsLeft = LOOT_TIMING.attemptsPerKill;
    this.nextMs = Math.max(this.nextMs, nowMs + LOOT_TIMING.firstDelayMs);
  }

  /** Full `inventory` (spawn, takeover, resync): the known revision restarts there. */
  onInventory(revision: number): void {
    this.counters.inventories++;
    this.revision = revision;
  }

  onDelta(delta: InventoryDeltaMessage): void {
    this.counters.deltas++;
    if (this.revision !== null && delta.revision !== this.revision + 1) this.counters.gaps++;
    this.revision = delta.revision;
    if (delta.reason !== 'loot') return;
    this.counters.picked++;
    for (const gain of delta.gained ?? []) {
      if (gain.itemId === this.currencyId) this.counters.currency += gain.qty;
      else this.counters.items += gain.qty;
    }
    this.awaitingSinceMs = null;
  }

  onLootRejected(reason: string): void {
    this.counters.rejected[reason] = (this.counters.rejected[reason] ?? 0) + 1;
    this.awaitingSinceMs = null;
    if (STOP_REASONS.has(reason)) this.attemptsLeft = 0;
  }

  onInventoryRejected(reason: string): void {
    this.counters.inventoryRejected[reason] = (this.counters.inventoryRejected[reason] ?? 0) + 1;
  }

  /** True when the bot should send `loot_pickup_nearest` now. */
  tick(nowMs: number, dead: boolean): boolean {
    if (this.awaitingSinceMs !== null) {
      if (nowMs - this.awaitingSinceMs < LOOT_TIMING.answerTimeoutMs) return false;
      this.counters.unanswered++;
      this.awaitingSinceMs = null;
    }
    if (!this.enabled || this.attemptsLeft <= 0) return false;
    if (dead) {
      this.attemptsLeft = 0;
      return false;
    }
    if (nowMs < this.nextMs) return false;
    this.attemptsLeft--;
    this.nextMs = nowMs + LOOT_TIMING.intervalMs;
    this.awaitingSinceMs = nowMs;
    this.counters.sent++;
    return true;
  }
}
