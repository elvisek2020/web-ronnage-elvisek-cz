import {
  bagSlotKey,
  type InventoryItem,
  type InventoryOp,
  type InventorySnapshot,
} from '@ronnage/shared';
import type { ContentBundle, EquipSlot } from '@ronnage/content-schema';
import type {
  Command,
  CommandHandler,
  CommandResult,
  EntityId,
  SimContext,
  World,
} from '../../core';
import { DeferredIntent, Inventory, PendingMutation, UseCooldown } from './components';
import { isBagPlace, itemOf, maxStackOf, sortedItems } from './rules';
import { inventoryStateOf } from './state';
import { INVENTORY_ERRORS, type InventoryMutation, type MutationDraft } from './types';

/** The inventory view of a loaded player, undefined otherwise. */
export function inventoryOf(world: World, entity: EntityId): Inventory | undefined {
  return world.exists(entity) ? world.get(entity, Inventory) : undefined;
}

/** Snapshot of a loaded player (server: full `inventory` message), items sorted by slot. */
export function inventorySnapshotOf(world: World, entity: EntityId): InventorySnapshot | undefined {
  const inventory = inventoryOf(world, entity);
  if (!inventory) return undefined;
  return {
    revision: inventory.revision,
    currency: inventory.currency,
    items: sortedItems(inventory).map((item) => ({ ...item })),
    ...(inventory.buckles && { buckles: { ...inventory.buckles } }),
  };
}

/** The item in an `equip:*` place, undefined when empty or not loaded. */
export function equippedItemOf(
  world: World,
  entity: EntityId,
  slot: EquipSlot,
): InventoryItem | undefined {
  return inventoryOf(world, entity)?.items[`equip:${slot}`];
}

/** True while a mutation of the entity waits for its commit. */
export function isInventoryBusy(world: World, entity: EntityId): boolean {
  return world.exists(entity) && world.has(entity, PendingMutation);
}

/**
 * M4.10 (review correctness-1): true while the entity's pending mutation is a BACKGROUND one (the
 * automatic loot pickup), so a player intent may wait for it instead of failing as `busy`.
 */
export function isBackgroundPending(world: World, entity: EntityId): boolean {
  if (!world.exists(entity)) return false;
  const pending = world.get(entity, PendingMutation);
  if (!pending) return false;
  return inventoryStateOf(world).pending.get(pending.mutationId)?.background === true;
}

/** M4.10: true while a deferred player inventory intent waits (`DeferredIntent`). */
export function hasDeferredIntent(world: World, entity: EntityId): boolean {
  return world.exists(entity) && world.has(entity, DeferredIntent);
}

/**
 * M6 (ADR 0050 §deferral): lets another module's player commands wait behind a background mutation
 * like the bag commands do. Call it once from the module's `subscribe`; the handlers check
 * `deferBehindBackground` themselves and run again (all checks) when their turn comes. A refusal then
 * is emitted as `inventory.intent_rejected` with their command type.
 */
export function registerDeferrable(world: World, handlers: readonly CommandHandler[]): void {
  const { deferrable } = inventoryStateOf(world);
  for (const handler of handlers) deferrable.set(handler.type, handler);
}

/**
 * M4.10 (ADR 0035 §7), public since M6: what a player command must do about a pending mutation of
 * its actor. Null = none is pending and nothing waits, go on; `{ok: true}` = only a background one
 * is pending and the command now waits as `DeferredIntent` (return it: accepted); otherwise `busy`.
 * A waiting intent counts even when the background mutation has just settled (its commit came
 * earlier in the same command batch): it runs later in this tick, nothing may overtake it.
 */
export function deferBehindBackground(
  ctx: SimContext,
  command: Command<unknown>,
): CommandResult | null {
  const { world, clock } = ctx;
  const entity = command.actor;
  if (entity === null || !world.exists(entity)) return null;
  const waiting = hasDeferredIntent(world, entity);
  if (!waiting && !isInventoryBusy(world, entity)) return null;
  if (waiting || !isBackgroundPending(world, entity)) {
    return { ok: false, reason: INVENTORY_ERRORS.busy };
  }
  world.add(entity, DeferredIntent, {
    type: command.type,
    payload: command.payload,
    sinceTick: clock.tick,
  });
  return { ok: true };
}

/**
 * Ops that put `grants` (items and/or `balance.currency.id`) into the entity's inventory: fill
 * existing stacks of the same stackable item (up to `balance.inventory.max_stack`), then free bag
 * places in ascending order; currency becomes one `currency` op. Null when it does not fit
 * completely (nothing partial) or the entity has no inventory. Pure planning, no event.
 */
export function planGrant(
  ctx: SimContext,
  entity: EntityId,
  grants: ReadonlyArray<{ itemId: string; qty: number }>,
): InventoryOp[] | null {
  const inventory = inventoryOf(ctx.world, entity);
  return inventory ? planGrantOn(ctx.content, inventory, grants) : null;
}

/** M6: an inventory to plan on: the live view or a draft (e.g. after planned removals, M6.1). */
export type InventoryDraft = Pick<Inventory, 'items' | 'currency'>;

/** `planGrant` on any inventory (same rules, no world access). */
export function planGrantOn(
  content: ContentBundle,
  inventory: Readonly<InventoryDraft>,
  grants: ReadonlyArray<{ itemId: string; qty: number }>,
): InventoryOp[] | null {
  if (grants.length === 0) return null;
  const currencyId = content.balance.currency.id;
  const bagSlots = content.balance.inventory.slots;
  const ops: InventoryOp[] = [];
  let currency = 0;
  /** Planned quantity per existing instance (after earlier grants of this plan). */
  const stackQty = new Map<string, number>();
  /** Planned `create` ops by item id (later grants of the same item top them up). */
  const created: Array<Extract<InventoryOp, { op: 'create' }>> = [];
  const taken = new Set<string>();
  const bagStacks = sortedItems(inventory).filter((item) => isBagPlace(content, item.slot));

  for (const grant of grants) {
    if (!Number.isSafeInteger(grant.qty) || grant.qty <= 0) return null;
    if (grant.itemId === currencyId) {
      currency += grant.qty;
      continue;
    }
    const item = itemOf(content, grant.itemId);
    if (!item) return null;
    const max = maxStackOf(content, grant.itemId);
    let remaining = grant.qty;
    if (item.stackable) {
      for (const stack of bagStacks) {
        if (remaining === 0) break;
        if (stack.itemId !== grant.itemId) continue;
        const qty = stackQty.get(stack.instanceId) ?? stack.qty;
        const room = max - qty;
        if (room <= 0) continue;
        const add = Math.min(room, remaining);
        stackQty.set(stack.instanceId, qty + add);
        const existing = ops.find(
          (op): op is Extract<InventoryOp, { op: 'add' }> =>
            op.op === 'add' && op.instanceId === stack.instanceId,
        );
        if (existing) existing.qty += add;
        else ops.push({ op: 'add', instanceId: stack.instanceId, qty: add });
        remaining -= add;
      }
      for (const op of created) {
        if (remaining === 0) break;
        if (op.itemId !== grant.itemId || op.qty >= max) continue;
        const add = Math.min(max - op.qty, remaining);
        op.qty += add;
        remaining -= add;
      }
    }
    while (remaining > 0) {
      const slot = freeBagPlace(inventory, bagSlots, taken);
      if (slot === null) return null;
      taken.add(slot);
      const qty = Math.min(max, remaining);
      const op: Extract<InventoryOp, { op: 'create' }> = {
        op: 'create',
        itemId: grant.itemId,
        qty,
        slot,
      };
      created.push(op);
      ops.push(op);
      remaining -= qty;
    }
  }
  if (currency > 0) {
    if (!Number.isSafeInteger(inventory.currency + currency)) return null;
    ops.push({ op: 'currency', delta: currency });
  }
  return ops.length > 0 ? ops : null;
}

/** First empty bag place not in `taken`, in ascending order; null when the bag is full. */
function freeBagPlace(
  inventory: Pick<Inventory, 'items'>,
  bagSlots: number,
  taken: ReadonlySet<string>,
): string | null {
  for (let i = 0; i < bagSlots; i++) {
    const key = bagSlotKey(i);
    if (!Object.hasOwn(inventory.items, key) && !taken.has(key)) return key;
  }
  return null;
}

/**
 * Registers a planned mutation: `busy` when one is pending, `invalid_actor` without inventory;
 * otherwise assigns the next `mutationId`, adds `PendingMutation`, stores it in the module state
 * (commit may arrive after the entity left) and emits `inventory.mutation_requested`.
 */
export function requestMutation(
  ctx: SimContext,
  entity: EntityId,
  draft: MutationDraft,
): { ok: true; mutationId: number } | { ok: false; reason: 'busy' | 'invalid_actor' } {
  const { world, bus } = ctx;
  const inventory = inventoryOf(world, entity);
  if (!inventory) return { ok: false, reason: 'invalid_actor' };
  if (world.has(entity, PendingMutation)) return { ok: false, reason: 'busy' };
  const state = inventoryStateOf(world);
  const mutationId = state.nextMutationId++;
  const mutation: InventoryMutation = {
    mutationId,
    entity,
    characterId: inventory.characterId,
    reason: draft.reason,
    expectedRevision: inventory.revision,
    ops: draft.ops.map((op) => structuredOp(op)),
  };
  if (draft.loot) mutation.loot = { lootId: draft.loot.lootId };
  if (draft.sourceRef !== undefined) mutation.sourceRef = draft.sourceRef;
  if (draft.gained) mutation.gained = draft.gained.map((g) => ({ itemId: g.itemId, qty: g.qty }));
  if (draft.effect) mutation.effect = { kind: draft.effect.kind, amount: draft.effect.amount };
  if (draft.background === true) mutation.background = true;
  if (draft.eventReward) {
    mutation.eventReward = { runId: draft.eventReward.runId, eventId: draft.eventReward.eventId };
  }
  if (draft.shop) {
    const { kind, shopId, lines, entryId } = draft.shop;
    mutation.shop = { kind, shopId };
    if (lines) mutation.shop.lines = lines.map((line) => ({ ...line }));
    if (entryId !== undefined) mutation.shop.entryId = entryId;
  }
  if (draft.quest) mutation.quest = { ...draft.quest };
  if (draft.answer !== undefined) mutation.answer = draft.answer;
  if (draft.buckle) mutation.buckle = { ...draft.buckle };
  if (draft.chest) {
    const { action, before, rows } = draft.chest;
    const items = before.items.map((i) => ({ ...i }));
    mutation.chest = { action, before: { ...before, items }, rows };
  }
  world.add(entity, PendingMutation, { mutationId });
  state.pending.set(mutationId, mutation);
  bus.emit('inventory.mutation_requested', { mutation });
  return { ok: true, mutationId };
}

/** Deep copy of an op (the mutation never shares objects with the planner). */
function structuredOp(op: InventoryOp): InventoryOp {
  if (op.op === 'swap') return { op: 'swap', a: { ...op.a }, b: { ...op.b } };
  return { ...op };
}

/** Mutations still waiting for their commit, oldest first (server drain on shutdown, tests). */
export function pendingMutations(world: World): readonly InventoryMutation[] {
  return [...inventoryStateOf(world).pending.values()].sort((a, b) => a.mutationId - b.mutationId);
}

/**
 * Milliseconds until the entity may use the next consumable (0 = now). The server turns a
 * `cooldown` rejection into `params.seconds = ceil(ms / 1000)`.
 */
export function useCooldownLeftMs(
  ctx: Pick<SimContext, 'world' | 'clock'>,
  entity: EntityId,
): number {
  const cooldown = ctx.world.exists(entity) ? ctx.world.get(entity, UseCooldown) : undefined;
  return cooldown ? Math.max(0, cooldown.readyAtMs - ctx.clock.nowMs) : 0;
}
