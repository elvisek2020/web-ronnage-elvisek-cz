/**
 * Looting bots (docs/milestones/M5.md §7): with `--loot` (needs `--attack`) a bot sends
 * `loot_pickup_nearest` after each of its kills, at most once per second and a few times per kill
 * (a kill may drop several things; each pickup takes one), until the server answers
 * `nothing_nearby` / `inventory_full`. Walking pauses while a pickup waits for its answer (a new
 * `move_to` would cancel the approach). The bot also tracks its inventory revision from
 * `inventory` / `inventory_delta`: a gap is always a server bug and fails the run. A pure state
 * machine like WalkController (time as `nowMs`).
 *
 * M4.10 (docs/milestones/M4.10.md §11, ADR 0035): the server picks drops up automatically within
 * `balance.loot.auto_pickup_radius_m` unless the character sent `set_auto_loot {on: false}`.
 * `--auto-loot <share>` (default 1) = share of bots that keep it on; the others switch it off after
 * every `self`. Every `inventory_delta` with reason `loot` counts as a gain: `manual` when a
 * `loot_pickup_nearest` of the bot was waiting for its answer, else `auto`. Since the review fix
 * (ADR 0035 §7) a pickup that meets an automatic claim still being saved WAITS on the server
 * (deferred) instead of answering `busy`; a `busy` for an auto bot can still happen in a corner case
 * (a second intent while one waits) and stays counted apart (`busyWithAuto`), never a failure.
 * Automatic refusals (`loot_rejected.auto`: `inventory_full`, `failed`, `claimed`) are counted in
 * `autoRejected`.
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

/** Gains of one pickup path (M4.10: automatic vs. `loot_pickup_nearest`). */
export interface LootGains {
  /** `inventory_delta` with reason `loot`. */
  picked: number;
  /** Items (pieces) and money gained through those deltas. */
  items: number;
  currency: number;
}

export interface LootCounters {
  /** `loot_pickup_nearest` messages sent. */
  sent: number;
  /** `inventory_delta` with reason `loot` (one per picked-up drop, automatic or manual). */
  picked: number;
  /** Items (pieces) and money gained through those deltas. */
  items: number;
  currency: number;
  /** M4.10: the same gains split by path (`auto` + `manual` = the totals above). */
  auto: LootGains;
  manual: LootGains;
  /** `loot_rejected` by reason (`nothing_nearby` is normal). */
  rejected: Record<string, number>;
  /** M4.10: `loot_rejected` with `auto: true` by reason (bag full; never a failure). */
  autoRejected: Record<string, number>;
  /** M4.10: `busy` answers to an auto bot's own pickup (an automatic claim was being saved). */
  busyWithAuto: number;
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

const emptyGains = (): LootGains => ({ picked: 0, items: 0, currency: 0 });

export function emptyLootCounters(): LootCounters {
  return {
    sent: 0,
    picked: 0,
    items: 0,
    currency: 0,
    auto: emptyGains(),
    manual: emptyGains(),
    rejected: {},
    autoRejected: {},
    busyWithAuto: 0,
    inventoryRejected: {},
    unanswered: 0,
    inventories: 0,
    deltas: 0,
    gaps: 0,
  };
}

function addCounts(into: Record<string, number>, from: Readonly<Record<string, number>>): void {
  for (const [reason, count] of Object.entries(from)) into[reason] = (into[reason] ?? 0) + count;
}

function addGains(into: LootGains, from: LootGains): void {
  into.picked += from.picked;
  into.items += from.items;
  into.currency += from.currency;
}

/**
 * M4.10: whether bot `index` keeps the automatic pickup on (`--auto-loot <share>`): the same even
 * spread as `--run` (share 1 = every bot, 0 = none, 0.5 = every second bot).
 */
export function isAutoLootBot(index: number, share: number): boolean {
  if (!(share > 0)) return false;
  if (share >= 1) return true;
  return Math.floor((index + 1) * share) > Math.floor(index * share);
}

/** Adds `from` into `into` (summary). */
export function addLootCounters(into: LootCounters, from: LootCounters): void {
  into.sent += from.sent;
  into.picked += from.picked;
  into.items += from.items;
  into.currency += from.currency;
  addGains(into.auto, from.auto);
  addGains(into.manual, from.manual);
  into.busyWithAuto += from.busyWithAuto;
  addCounts(into.autoRejected, from.autoRejected);
  into.unanswered += from.unanswered;
  into.inventories += from.inventories;
  into.deltas += from.deltas;
  into.gaps += from.gaps;
  addCounts(into.rejected, from.rejected);
  addCounts(into.inventoryRejected, from.inventoryRejected);
}

export class LootController {
  readonly counters: LootCounters = emptyLootCounters();
  private attemptsLeft = 0;
  private nextMs = 0;
  private awaitingSinceMs: number | null = null;
  private revision: number | null = null;

  /**
   * `enabled` = `--loot`; `currencyId` (`balance.currency.id`) tells money from items in `gained`;
   * `autoLoot` (M4.10) = the bot keeps the server's automatic pickup on.
   */
  constructor(
    private readonly enabled: boolean,
    private readonly currencyId = 'currency.gold',
    private readonly autoLoot = true,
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
    // M4.10: a waiting `loot_pickup_nearest` takes the delta as its answer; otherwise the server
    // picked the drop up on its own.
    const gains = this.awaitingSinceMs !== null ? this.counters.manual : this.counters.auto;
    this.counters.picked++;
    gains.picked++;
    for (const gain of delta.gained ?? []) {
      if (gain.itemId === this.currencyId) {
        this.counters.currency += gain.qty;
        gains.currency += gain.qty;
      } else {
        this.counters.items += gain.qty;
        gains.items += gain.qty;
      }
    }
    this.awaitingSinceMs = null;
  }

  /** `loot_rejected`; `auto` (M4.10) = the automatic pickup's quiet refusal (not an answer). */
  onLootRejected(reason: string, auto = false): void {
    if (auto) {
      this.counters.autoRejected[reason] = (this.counters.autoRejected[reason] ?? 0) + 1;
      return;
    }
    this.awaitingSinceMs = null;
    if (reason === 'busy' && this.autoLoot) {
      // An automatic claim of the same character is still being saved: try again next interval.
      this.counters.busyWithAuto++;
      return;
    }
    this.counters.rejected[reason] = (this.counters.rejected[reason] ?? 0) + 1;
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
