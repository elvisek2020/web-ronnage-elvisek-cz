/**
 * Command handlers of `inventory` (docs/milestones/M5.md §4.4 lists the exact validation order of
 * each). Player intents only PLAN a mutation (`requestMutation`); nothing changes before the
 * server's InventoryService committed it and sent `inventory.commit` (no optimistic state).
 */
import { EquipSlotSchema } from '@ronnage/content-schema';
import {
  applyInventoryOps,
  equipSlotKey,
  firstFreeBagSlot,
  isBagSlotKey,
  type InventoryItem,
  type InventoryOp,
} from '@ronnage/shared';
import { z } from 'zod';
import type { Command, CommandHandler, CommandResult, EntityId, SimContext } from '../../core';
import { Player } from '../presence';
import { Level } from '../progression';
import { Dead, Health, Mana, restoreVitals } from '../vitals';
import {
  inventoryOf,
  isBackgroundPending,
  planGrant,
  requestMutation,
  useCooldownLeftMs,
} from './api';
import { DeferredIntent, Inventory, PendingMutation, UseCooldown } from './components';
import {
  applyEquipmentChanges,
  applyOptionsOf,
  changedSlots,
  findInstance,
  isBagPlace,
  itemOf,
  itemsBySlot,
  maxStackOf,
} from './rules';
import { inventoryStateOf } from './state';
import {
  COMMIT_FAILURES,
  INVENTORY_COMMANDS,
  INVENTORY_ERRORS,
  type CommitPayload,
  type DestroyPayload,
  type EquipPayload,
  type GrantPayload,
  type InventoryMutation,
  type MovePayload,
  type ReloadPayload,
  type UnequipPayload,
  type UsePayload,
} from './types';

const fail = (reason: string): CommandResult => ({ ok: false, reason });

/** Instance ids and slot keys are short strings (UUIDs, `bag:39`); the cap only bounds garbage. */
const IdString = z.string().min(1).max(64);
const EntityIdSchema = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const Qty = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);

const EquipSchema = z.object({ instanceId: IdString });
const UnequipSchema = z.object({ slot: EquipSlotSchema, toSlot: IdString.optional() });
const MoveSchema = z.object({ from: IdString, to: IdString });
const InstanceSchema = z.object({ instanceId: IdString });
const GrantSchema = z.object({
  entity: EntityIdSchema,
  itemId: IdString,
  qty: Qty,
  sourceRef: z.string().min(1).max(200).optional(),
});
const SnapshotSchema = z.object({
  revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  currency: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  items: z
    .array(z.object({ slot: IdString, instanceId: IdString, itemId: IdString, qty: Qty }))
    .max(256),
});
const CommitSchema = z.union([
  z.object({
    mutationId: EntityIdSchema,
    ok: z.literal(true),
    revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    created: z.array(z.object({ opIndex: z.number().int().min(0), instanceId: IdString })),
  }),
  z.object({ mutationId: EntityIdSchema, ok: z.literal(false), reason: z.enum(COMMIT_FAILURES) }),
]);
const ReloadSchema = z.object({ entity: EntityIdSchema, snapshot: SnapshotSchema });

interface Actor {
  entity: EntityId;
  inventory: Inventory;
}

type Prefixed<T> = { ok: true; value: T } | { ok: false; result: CommandResult };

/**
 * Common prefix of the player commands (M5.md §4.4): actor null → `forbidden`; payload →
 * `invalid_payload`; actor with `Inventory` → `invalid_actor`; `Dead` → `dead`; pending mutation
 * → `busy`. M4.10 (ADR 0035 §7, review correctness-1): when the pending mutation is a BACKGROUND
 * one (automatic loot pickup) and no other intent waits, the command is stored as `DeferredIntent`
 * and answers `ok` (accepted, runs after the pending mutation settled: `inventory.resume_deferred`).
 */
function playerPrefix<S extends z.ZodType>(
  command: Command<unknown>,
  ctx: SimContext,
  schema: S,
): Prefixed<{ actor: Actor; payload: z.output<S> }> {
  if (command.actor === null) return { ok: false, result: fail(INVENTORY_ERRORS.forbidden) };
  const parsed = schema.safeParse(command.payload);
  if (!parsed.success) return { ok: false, result: fail(INVENTORY_ERRORS.invalid_payload) };
  const { world } = ctx;
  const entity = command.actor;
  const inventory = inventoryOf(world, entity);
  if (!inventory) return { ok: false, result: fail(INVENTORY_ERRORS.invalid_actor) };
  if (world.has(entity, Dead)) return { ok: false, result: fail(INVENTORY_ERRORS.dead) };
  if (world.has(entity, PendingMutation)) {
    if (isBackgroundPending(world, entity) && !world.has(entity, DeferredIntent)) {
      world.add(entity, DeferredIntent, {
        type: command.type,
        payload: command.payload,
        sinceTick: ctx.clock.tick,
      });
      return { ok: false, result: { ok: true } };
    }
    return { ok: false, result: fail(INVENTORY_ERRORS.busy) };
  }
  return { ok: true, value: { actor: { entity, inventory }, payload: parsed.data } };
}

/** System commands accept only a null actor. */
function systemPrefix<S extends z.ZodType>(
  command: Command<unknown>,
  schema: S,
): Prefixed<z.output<S>> {
  if (command.actor !== null) return { ok: false, result: fail(INVENTORY_ERRORS.forbidden) };
  const parsed = schema.safeParse(command.payload);
  if (!parsed.success) return { ok: false, result: fail(INVENTORY_ERRORS.invalid_payload) };
  return { ok: true, value: parsed.data };
}

/** `requestMutation` as a command result (busy / invalid_actor cannot happen after the prefix). */
function request(
  ctx: SimContext,
  entity: EntityId,
  draft: Parameters<typeof requestMutation>[2],
): CommandResult {
  const requested = requestMutation(ctx, entity, draft);
  return requested.ok ? { ok: true } : fail(requested.reason);
}

/** The item in a bag place with `instanceId`, undefined otherwise. */
function bagInstance(
  ctx: SimContext,
  inventory: Inventory,
  instanceId: string,
): InventoryItem | undefined {
  const item = findInstance(inventory, instanceId);
  return item && isBagPlace(ctx.content, item.slot) ? item : undefined;
}

/** The item at a slot key, undefined when the place is empty. */
function at(inventory: Inventory, slot: string): InventoryItem | undefined {
  return Object.hasOwn(inventory.items, slot) ? inventory.items[slot] : undefined;
}

export const equipCommand: CommandHandler<EquipPayload> = {
  type: INVENTORY_COMMANDS.equip,
  handle(command, ctx) {
    const prefix = playerPrefix(command, ctx, EquipSchema);
    if (!prefix.ok) return prefix.result;
    const { actor, payload } = prefix.value;
    const { entity, inventory } = actor;
    const { world, content } = ctx;
    const item = bagInstance(ctx, inventory, payload.instanceId);
    if (!item) return fail(INVENTORY_ERRORS.not_found);
    const template = itemOf(content, item.itemId);
    if (!template?.slot) return fail(INVENTORY_ERRORS.not_equippable);
    const classId = world.get(entity, Player)?.classId;
    if (
      template.classes &&
      (classId === undefined || !(template.classes as readonly string[]).includes(classId))
    ) {
      return fail(INVENTORY_ERRORS.wrong_class);
    }
    const level = world.get(entity, Level)?.level ?? 1;
    if (template.req_level > level) return fail(INVENTORY_ERRORS.level_too_low);
    const target = equipSlotKey(template.slot);
    const worn = at(inventory, target);
    const op: InventoryOp = worn
      ? {
          op: 'swap',
          a: { instanceId: item.instanceId, slot: item.slot },
          b: { instanceId: worn.instanceId, slot: target },
        }
      : { op: 'move', instanceId: item.instanceId, from: item.slot, to: target };
    return request(ctx, entity, { reason: 'equip', ops: [op] });
  },
};

export const unequipCommand: CommandHandler<UnequipPayload> = {
  type: INVENTORY_COMMANDS.unequip,
  handle(command, ctx) {
    const prefix = playerPrefix(command, ctx, UnequipSchema);
    if (!prefix.ok) return prefix.result;
    const { actor, payload } = prefix.value;
    const { entity, inventory } = actor;
    const bagSlots = ctx.content.balance.inventory.slots;
    const from = equipSlotKey(payload.slot);
    const worn = at(inventory, from);
    if (!worn) return fail(INVENTORY_ERRORS.not_found);
    const wanted = payload.toSlot;
    const to =
      wanted !== undefined && isBagSlotKey(wanted, bagSlots) && !at(inventory, wanted)
        ? wanted
        : firstFreeBagSlot(Object.values(inventory.items), bagSlots);
    if (to === null) return fail(INVENTORY_ERRORS.bag_full);
    return request(ctx, entity, {
      reason: 'unequip',
      ops: [{ op: 'move', instanceId: worn.instanceId, from, to }],
    });
  },
};

export const moveCommand: CommandHandler<MovePayload> = {
  type: INVENTORY_COMMANDS.move,
  handle(command, ctx) {
    const prefix = playerPrefix(command, ctx, MoveSchema);
    if (!prefix.ok) return prefix.result;
    const { actor, payload } = prefix.value;
    const { entity, inventory } = actor;
    const { content } = ctx;
    const { from, to } = payload;
    if (!isBagPlace(content, from) || !isBagPlace(content, to) || from === to) {
      return fail(INVENTORY_ERRORS.invalid_payload);
    }
    const source = at(inventory, from);
    if (!source) return fail(INVENTORY_ERRORS.not_found);
    const target = at(inventory, to);
    let ops: InventoryOp[];
    if (!target) {
      ops = [{ op: 'move', instanceId: source.instanceId, from, to }];
    } else {
      const room = maxStackOf(content, target.itemId) - target.qty;
      const sameStackable =
        target.itemId === source.itemId && itemOf(content, source.itemId)?.stackable === true;
      if (sameStackable && room > 0) {
        const n = Math.min(source.qty, room);
        ops = [
          { op: 'add', instanceId: target.instanceId, qty: n },
          { op: 'remove', instanceId: source.instanceId, qty: n },
        ];
      } else {
        ops = [
          {
            op: 'swap',
            a: { instanceId: source.instanceId, slot: from },
            b: { instanceId: target.instanceId, slot: to },
          },
        ];
      }
    }
    return request(ctx, entity, { reason: 'move', ops });
  },
};

export const destroyCommand: CommandHandler<DestroyPayload> = {
  type: INVENTORY_COMMANDS.destroy,
  handle(command, ctx) {
    const prefix = playerPrefix(command, ctx, InstanceSchema);
    if (!prefix.ok) return prefix.result;
    const { actor, payload } = prefix.value;
    const item = findInstance(actor.inventory, payload.instanceId);
    if (!item) return fail(INVENTORY_ERRORS.not_found);
    return request(ctx, actor.entity, {
      reason: 'destroy',
      ops: [{ op: 'remove', instanceId: item.instanceId, qty: item.qty }],
    });
  },
};

export const useCommand: CommandHandler<UsePayload> = {
  type: INVENTORY_COMMANDS.use,
  handle(command, ctx) {
    const prefix = playerPrefix(command, ctx, InstanceSchema);
    if (!prefix.ok) return prefix.result;
    const { actor, payload } = prefix.value;
    const { entity, inventory } = actor;
    const { world, content, clock } = ctx;
    const item = bagInstance(ctx, inventory, payload.instanceId);
    if (!item) return fail(INVENTORY_ERRORS.not_found);
    const template = itemOf(content, item.itemId);
    if (template?.type !== 'consumable' || !template.use) return fail(INVENTORY_ERRORS.not_usable);
    const level = world.get(entity, Level)?.level ?? 1;
    if (template.req_level > level) return fail(INVENTORY_ERRORS.level_too_low);
    if (useCooldownLeftMs(ctx, entity) > 0) return fail(INVENTORY_ERRORS.cooldown);
    const { kind, amount } = template.use;
    if (kind === 'restore_hp') {
      const health = world.get(entity, Health);
      if (!health || health.hp >= health.maxHp) return fail(INVENTORY_ERRORS.not_needed);
    } else {
      const mana = world.get(entity, Mana);
      if (!mana || mana.mp >= mana.maxMp) return fail(INVENTORY_ERRORS.not_needed);
    }
    const result = request(ctx, entity, {
      reason: 'use',
      ops: [{ op: 'remove', instanceId: item.instanceId, qty: 1 }],
      effect: { kind, amount },
    });
    if (result.ok) {
      world.add(entity, UseCooldown, {
        readyAtMs: clock.nowMs + content.balance.inventory.use_cooldown_s * 1000,
      });
    }
    return result;
  },
};

export const grantCommand: CommandHandler<GrantPayload> = {
  type: INVENTORY_COMMANDS.grant,
  handle(command, ctx) {
    const prefix = systemPrefix(command, GrantSchema);
    if (!prefix.ok) return prefix.result;
    const { entity, itemId, qty, sourceRef } = prefix.value;
    const { world, content } = ctx;
    if (!inventoryOf(world, entity)) return fail(INVENTORY_ERRORS.invalid_actor);
    if (itemId !== content.balance.currency.id && !itemOf(content, itemId)) {
      return fail(INVENTORY_ERRORS.unknown_item);
    }
    if (world.has(entity, PendingMutation)) return fail(INVENTORY_ERRORS.busy);
    const ops = planGrant(ctx, entity, [{ itemId, qty }]);
    if (!ops) return fail(INVENTORY_ERRORS.bag_full);
    return request(ctx, entity, {
      reason: 'gm_grant',
      ops,
      gained: [{ itemId, qty }],
      ...(sourceRef !== undefined ? { sourceRef } : {}),
    });
  },
};

/** Clears the entity's `PendingMutation` when it belongs to `mutationId`. */
function clearPending(ctx: SimContext, entity: EntityId, mutationId: number): void {
  const { world } = ctx;
  if (!world.exists(entity)) return;
  if (world.get(entity, PendingMutation)?.mutationId === mutationId) {
    world.remove(entity, PendingMutation);
  }
}

/** The item a `use` mutation consumes (its `remove` op), looked up in the view before the commit. */
function usedItemId(mutation: InventoryMutation, before: Inventory): string | undefined {
  const remove = mutation.ops.find((op) => op.op === 'remove');
  if (remove?.op !== 'remove') return undefined;
  return findInstance(before, remove.instanceId)?.itemId;
}

export const commitCommand: CommandHandler<CommitPayload> = {
  type: INVENTORY_COMMANDS.commit,
  handle(command, ctx) {
    const prefix = systemPrefix(command, CommitSchema);
    if (!prefix.ok) return prefix.result;
    const payload = prefix.value;
    const { world, bus, content } = ctx;
    const state = inventoryStateOf(world);
    const mutation = state.pending.get(payload.mutationId);
    if (!mutation) return fail(INVENTORY_ERRORS.unknown_mutation);
    state.pending.delete(payload.mutationId);
    const { entity } = mutation;
    clearPending(ctx, entity, mutation.mutationId);

    if (!payload.ok) {
      // The cooldown was set when the use was requested; nothing was drunk.
      if (mutation.reason === 'use' && world.exists(entity)) world.remove(entity, UseCooldown);
      bus.emit('inventory.mutation_failed', { mutation, reason: payload.reason });
      return { ok: true };
    }

    const inventory = inventoryOf(world, entity);
    const notApplied = (): CommandResult => {
      bus.emit('inventory.committed', {
        mutation,
        entity,
        applied: false,
        revision: payload.revision,
        changed: [],
        currency: inventory?.currency ?? 0,
      });
      return { ok: true };
    };
    if (!inventory || inventory.revision !== mutation.expectedRevision) return notApplied();
    const ids = new Map(payload.created.map((c) => [c.opIndex, c.instanceId]));
    const result = applyInventoryOps(
      {
        revision: inventory.revision,
        currency: inventory.currency,
        items: Object.values(inventory.items),
      },
      mutation.ops,
      applyOptionsOf(content, (opIndex) => ids.get(opIndex) ?? ''),
    );
    if (!result.ok) return notApplied();

    const items = itemsBySlot(result.snapshot.items);
    const changed = changedSlots(inventory.items, items);
    const usedItem = mutation.effect ? usedItemId(mutation, inventory) : undefined;
    world.add(entity, Inventory, {
      characterId: inventory.characterId,
      revision: payload.revision,
      currency: result.snapshot.currency,
      items,
    });
    applyEquipmentChanges(ctx, entity, changed, items);
    if (mutation.effect) {
      const { kind, amount } = mutation.effect;
      const restored = restoreVitals(
        ctx,
        entity,
        kind === 'restore_hp' ? { hp: amount } : { mp: amount },
      );
      bus.emit('inventory.item_used', {
        entity,
        itemId: usedItem ?? '',
        kind,
        amount: kind === 'restore_hp' ? restored.hp : restored.mp,
      });
    }
    bus.emit('inventory.committed', {
      mutation,
      entity,
      applied: true,
      revision: payload.revision,
      changed,
      currency: result.snapshot.currency,
    });
    return { ok: true };
  },
};

export const reloadCommand: CommandHandler<ReloadPayload> = {
  type: INVENTORY_COMMANDS.reload,
  handle(command, ctx) {
    const prefix = systemPrefix(command, ReloadSchema);
    if (!prefix.ok) return prefix.result;
    const { entity, snapshot } = prefix.value;
    const { world, bus } = ctx;
    const inventory = inventoryOf(world, entity);
    if (!inventory) return fail(INVENTORY_ERRORS.invalid_actor);
    // M5.md §4.4: a pending mutation's commit would be judged against a replaced view; its
    // conflict leads to another reload once it settled.
    if (world.has(entity, PendingMutation)) return fail(INVENTORY_ERRORS.busy);
    const items = itemsBySlot(snapshot.items);
    const changed = changedSlots(inventory.items, items);
    world.add(entity, Inventory, {
      characterId: inventory.characterId,
      revision: snapshot.revision,
      currency: snapshot.currency,
      items,
    });
    applyEquipmentChanges(ctx, entity, changed, items);
    bus.emit('inventory.reloaded', { entity, revision: snapshot.revision });
    return { ok: true };
  },
};
