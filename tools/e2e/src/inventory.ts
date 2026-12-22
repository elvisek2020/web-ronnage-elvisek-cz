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

/** M4.10 loot timings (`balance.loot`, ADR 0035) the lifetime checks compare against. */
export interface LootTimings {
  protectS: number;
  despawnS: number;
  expiryWarningS: number;
}

/**
 * M4.10: what one client saw of a single drop over time (`observe` it every poll with the drop's
 * current state, undefined once it is gone). Times are local receipt times (ms).
 */
export class DropLifetime {
  firstSeenAt: number | null = null;
  /** State at the first sight (protection and owner, `expiring` must still be false). */
  first: { ownerId: number; isProtected: boolean; expiring: boolean } | null = null;
  /** First time the drop was no longer protected (`isProtected` false). */
  unprotectedAt: number | null = null;
  /** First time `expiring` was true. */
  expiringAt: number | null = null;
  /** First poll without the drop after it was seen. */
  goneAt: number | null = null;

  observe(drop: LootStateView | undefined, nowMs: number): void {
    if (this.goneAt !== null) return;
    if (drop === undefined) {
      if (this.firstSeenAt !== null) this.goneAt = nowMs;
      return;
    }
    if (this.firstSeenAt === null) {
      this.firstSeenAt = nowMs;
      this.first = {
        ownerId: drop.ownerId,
        isProtected: drop.isProtected,
        expiring: drop.expiring,
      };
    }
    if (!drop.isProtected && this.unprotectedAt === null) this.unprotectedAt = nowMs;
    if (drop.expiring && this.expiringAt === null) this.expiringAt = nowMs;
  }

  get done(): boolean {
    return this.goneAt !== null;
  }
}

/**
 * Problems of an untouched drop's lifetime (empty = ok). The drop was first seen at most
 * `sightSlackMs` after it appeared, so lower bounds allow that much; it must be gone within
 * `despawn_s` + `lateSlackMs` of the first sight (M4.10 §11: + 2 s). Pure.
 */
export function dropLifetimeProblems(
  seen: DropLifetime,
  rules: LootTimings,
  ownerId: number,
  slack: { sightSlackMs: number; lateSlackMs: number },
): string[] {
  const { firstSeenAt, first, unprotectedAt, expiringAt, goneAt } = seen;
  if (firstSeenAt === null || first === null) return ['the drop was never seen'];
  const problems: string[] = [];
  const since = (at: number) => at - firstSeenAt;
  const fmt = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
  if (first.ownerId !== ownerId || !first.isProtected) {
    problems.push(
      `at first sight ownerId ${first.ownerId} protected ${String(first.isProtected)}, expected owner ${ownerId} protected`,
    );
  }
  if (first.expiring) problems.push('expiring already at first sight');
  const protectMs = rules.protectS * 1000;
  const warnMs = (rules.despawnS - rules.expiryWarningS) * 1000;
  const despawnMs = rules.despawnS * 1000;
  if (unprotectedAt === null) problems.push('the protection never ended');
  else if (since(unprotectedAt) < protectMs - slack.sightSlackMs) {
    problems.push(
      `protection ended after ${fmt(since(unprotectedAt))}, protect_s ${rules.protectS}`,
    );
  } else if (since(unprotectedAt) > protectMs + slack.lateSlackMs) {
    problems.push(
      `protection ended only after ${fmt(since(unprotectedAt))}, protect_s ${rules.protectS}`,
    );
  }
  if (expiringAt === null) problems.push('never showed expiring');
  else if (since(expiringAt) < warnMs - slack.sightSlackMs) {
    problems.push(
      `expiring after ${fmt(since(expiringAt))}, expected from ${fmt(warnMs)} (despawn_s − expiry_warning_s)`,
    );
  }
  if (goneAt === null) {
    problems.push(`still there ${fmt(despawnMs + slack.lateSlackMs)} after the first sight`);
  } else {
    if (since(goneAt) < despawnMs - slack.sightSlackMs) {
      problems.push(`vanished after ${fmt(since(goneAt))}, despawn_s ${rules.despawnS}`);
    }
    if (since(goneAt) > despawnMs + slack.lateSlackMs) {
      problems.push(
        `vanished only after ${fmt(since(goneAt))}, expected within despawn_s ${rules.despawnS} + ${fmt(slack.lateSlackMs)}`,
      );
    }
    if (expiringAt !== null && goneAt < expiringAt) problems.push('vanished before expiring');
  }
  return problems;
}
