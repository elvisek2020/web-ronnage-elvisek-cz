import type { ContentBundle } from '@ronnage/content-schema';
import { applyInventoryOps, parseSlotKey, type InventoryOp } from '@ronnage/shared';
import type { EntityId, SimContext, World } from '../../core';
import { inventoryOf, planGrantOn, type InventoryDraft } from './api';
import { applyOptionsOf, maxStackOf, sortedItems } from './rules';

export interface ItemAmount {
  /** Item id; `give` also takes `balance.currency.id`. */
  itemId: string;
  qty: number;
}

export type ExchangePlan =
  | { ok: true; ops: InventoryOp[] }
  /** The bag (worn pieces never count) holds less than `take`. */
  | { ok: false; reason: 'missing_items' }
  /** `slotsNeeded` = bag places still missing after everything of `take` left. */
  | { ok: false; reason: 'bag_full'; slotsNeeded: number }
  /** An unknown item, a bad quantity, an overflow of the money, or nothing to do. */
  | { ok: false; reason: 'invalid' };

/** Pieces of an item in the bag; stacks in `equip:*` places never count. */
export function bagCountOf(world: World, entity: EntityId): (itemId: string) => number {
  const items = Object.values(inventoryOf(world, entity)?.items ?? {});
  return (itemId) =>
    items.reduce(
      (sum, item) =>
        item.itemId === itemId && parseSlotKey(item.slot)?.kind === 'bag' ? sum + item.qty : sum,
      0,
    );
}

/**
 * M6.1 (ADR 0051): takes `take` from the bag stacks, lowest place first, and puts `give` into what is
 * left, as ONE list of ops. Everything is removed before anything is created, so a handed-in stack
 * frees its place for the reward and the DB never sees two rows in one place. Pure planning.
 */
export function planExchange(
  ctx: SimContext,
  entity: EntityId,
  take: readonly ItemAmount[],
  give: readonly ItemAmount[],
): ExchangePlan {
  const inventory = inventoryOf(ctx.world, entity);
  return inventory
    ? planExchangeOn(ctx.content, inventory, take, give)
    : { ok: false, reason: 'invalid' };
}

/** `planExchange` on any inventory (same rules, no world access). */
export function planExchangeOn(
  content: ContentBundle,
  inventory: Readonly<InventoryDraft>,
  take: readonly ItemAmount[],
  give: readonly ItemAmount[],
): ExchangePlan {
  const wanted = new Map<string, number>();
  for (const { itemId, qty } of take) {
    if (!Number.isSafeInteger(qty) || qty <= 0) return { ok: false, reason: 'invalid' };
    wanted.set(itemId, (wanted.get(itemId) ?? 0) + qty);
  }
  const removes: InventoryOp[] = [];
  for (const item of sortedItems(inventory)) {
    const missing = wanted.get(item.itemId) ?? 0;
    if (missing === 0 || parseSlotKey(item.slot)?.kind !== 'bag') continue;
    const qty = Math.min(missing, item.qty);
    removes.push({ op: 'remove', instanceId: item.instanceId, qty });
    wanted.set(item.itemId, missing - qty);
  }
  if ([...wanted.values()].some((missing) => missing > 0)) {
    return { ok: false, reason: 'missing_items' };
  }
  if (give.length === 0) {
    return removes.length > 0 ? { ok: true, ops: removes } : { ok: false, reason: 'invalid' };
  }

  let draft = inventory;
  if (removes.length > 0) {
    const removed = applyInventoryOps(
      { revision: 0, currency: inventory.currency, items: Object.values(inventory.items) },
      removes,
      applyOptionsOf(content, () => ''),
    );
    if (!removed.ok) return { ok: false, reason: 'invalid' };
    draft = {
      currency: removed.snapshot.currency,
      items: Object.fromEntries(removed.snapshot.items.map((item) => [item.slot, item])),
    };
  }
  const grants = planGrantOn(content, draft, give);
  if (grants) return { ok: true, ops: [...removes, ...grants] };

  // Does not fit: the same plan in a bag that is certainly large enough shows what is missing.
  const { slots } = content.balance.inventory;
  const extra = give.reduce((sum, g) => sum + Math.ceil(g.qty / maxStackOf(content, g.itemId)), 0);
  if (!Number.isSafeInteger(slots + extra)) return { ok: false, reason: 'invalid' };
  const roomy = planGrantOn(
    {
      ...content,
      balance: {
        ...content.balance,
        inventory: { ...content.balance.inventory, slots: slots + extra },
      },
    },
    draft,
    give,
  );
  const slotsNeeded = (roomy ?? []).filter((op) => {
    const place = op.op === 'create' ? parseSlotKey(op.slot) : null;
    return place?.kind === 'bag' && place.index >= slots;
  }).length;
  return slotsNeeded > 0
    ? { ok: false, reason: 'bag_full', slotsNeeded }
    : { ok: false, reason: 'invalid' };
}
