/**
 * M4.10 automatic loot pickup (ADR 0035, docs/milestones/M4.10.md §4): the `loot.set_auto`
 * command and the `loot.auto_pickup` system.
 */
import { z } from 'zod';
import type { Command, CommandHandler, EntityId, SimContext, SystemDef } from '../../core';
import { isInventoryBusy, planGrant } from '../inventory';
import { Player } from '../presence';
import { InZone, Position } from '../spatial';
import { autoLootEnabled, mayPickUp } from './api';
import { pickupCommand, pickupNearestCommand } from './commands';
import { AutoLoot, Loot, LootApproach, LootDeferred } from './components';
import { HELPER_REACH_M, helperAt, isOwnProtected } from './helper';
import { claimDrop, resolvePicker, type Picker } from './pickup';
import { lootStateOf } from './state';
import { LOOT_COMMANDS, LOOT_ERRORS, type LootError, type SetAutoLootPayload } from './types';

const SetAutoSchema = z.strictObject({ on: z.boolean() });

/**
 * `loot.set_auto {on}` (actor = a player entity): stores the preference (`AutoLoot`). Idempotent.
 * Errors: `invalid_payload`, `invalid_actor` (no player). Allowed while dead (the preference only
 * matters once alive again). A change of the value forgets the player's "bag full" notices, so
 * switching off and on again may report a still-full bag once more (M4.10.md §4.2 step 5).
 */
export const setAutoCommand: CommandHandler<SetAutoLootPayload> = {
  type: LOOT_COMMANDS.setAuto,
  handle(command, ctx) {
    const parsed = SetAutoSchema.safeParse(command.payload);
    if (!parsed.success) return { ok: false, reason: LOOT_ERRORS.invalid_payload };
    const { world } = ctx;
    const actor = command.actor;
    if (actor === null || !world.exists(actor) || !world.has(actor, Player)) {
      return { ok: false, reason: LOOT_ERRORS.invalid_actor };
    }
    if (autoLootEnabled(world, actor) !== parsed.data.on) {
      lootStateOf(world).autoFullNotified.delete(actor);
    }
    world.add(actor, AutoLoot, { on: parsed.data.on });
    return { ok: true };
  },
};

/** A drop on the ground as seen by the automatic pickup this tick. */
interface GroundDrop {
  entity: EntityId;
  zoneId: string;
  x: number;
  z: number;
}

const DEFERRED_HANDLERS: ReadonlyMap<string, CommandHandler> = new Map(
  [pickupCommand, pickupNearestCommand].map(
    (handler) => [handler.type, handler as CommandHandler] as const,
  ),
);

/**
 * M4.10 (ADR 0035 §7, review correctness-1): manual pickups deferred behind an automatic claim run
 * first, as soon as the player has no pending mutation (ascending entity id). A refusal becomes
 * `loot.pickup_failed` (`lootId` of the payload, null for `loot.pickup_nearest`).
 */
function resumeDeferredPickups(ctx: SimContext): void {
  const { world, bus } = ctx;
  const waiting = world.query(LootDeferred);
  if (waiting.length === 0) return;
  for (const entity of [...waiting].sort((a, b) => a - b)) {
    if (!world.exists(entity) || isInventoryBusy(world, entity)) continue;
    const intent = world.require(entity, LootDeferred);
    world.remove(entity, LootDeferred);
    const handler = DEFERRED_HANDLERS.get(intent.type);
    if (!handler) continue;
    const command: Command = { type: intent.type, actor: entity, payload: intent.payload };
    const result = handler.handle(command, ctx);
    if (result.ok) continue;
    const lootId = (intent.payload as { lootId?: unknown } | null)?.lootId;
    bus.emit('loot.pickup_failed', {
      entity,
      lootId: typeof lootId === 'number' ? lootId : null,
      reason: result.reason as LootError,
    });
  }
}

/**
 * `loot.auto_pickup` (phase `update`, order 21: after `loot.approach` (20), so a player arriving at
 * its manual target picks that one first, and after `inventory.resume_deferred` (19), so a player
 * inventory intent deferred behind an automatic claim takes the free slot first). M4.10.md §4.2:
 * first the deferred manual pickups (`LootDeferred`) run; then for every living player (ascending
 * entity id) with auto pickup on, no pending inventory mutation, no deferred pickup and no
 * `LootApproach`, claim the nearest drop it may take within `balance.loot.auto_pickup_radius_m`
 * (distance, then entity id) through the claim path of `loot.pickup` (`claimDrop {auto: true}`, a
 * background mutation), at most one claim per player per tick. Drops that do not fit are reported
 * once per (player, drop) as `loot.pickup_failed {reason: 'inventory_full', auto: true}` and stay
 * on the ground; a drop whose automatic claim failed in the DB is skipped for good (review
 * security-1). Never walks, stops, stands up or interrupts the player; a pending mutation (`busy`)
 * simply retries on a later tick.
 */
export const autoPickupSystem: SystemDef = {
  id: 'loot.auto_pickup',
  phase: 'update',
  order: 21,
  run(ctx) {
    const { world } = ctx;
    resumeDeferredPickups(ctx);
    const dropEntities = world.query(Loot, Position, InZone);
    if (dropEntities.length === 0) return;
    const ground: GroundDrop[] = dropEntities.map((entity) => {
      const position = world.require(entity, Position);
      return {
        entity,
        zoneId: world.require(entity, InZone).zoneId,
        x: position.x,
        z: position.z,
      };
    });
    for (const entity of world.query(Player, Position, InZone)) {
      if (!autoLootEnabled(world, entity)) continue;
      if (world.has(entity, LootApproach) || world.has(entity, LootDeferred)) continue;
      if (isInventoryBusy(world, entity)) continue;
      const picker = resolvePicker(ctx, entity);
      if (typeof picker === 'string') continue; // dead or not loaded
      autoPickupFor(ctx, picker, ground);
    }
  },
};

/** One player's automatic pickup of this tick (M4.10.md §4.2 steps 2–3). */
function autoPickupFor(ctx: SimContext, picker: Picker, ground: readonly GroundDrop[]): void {
  const { world, content, clock, bus } = ctx;
  const radius = content.balance.loot.auto_pickup_radius_m;
  const candidates: Array<{ entity: EntityId; distance: number }> = [];
  const failed = lootStateOf(world).autoFailed.get(picker.entity);
  // D2: the second middle. Whatever it adds is fetched, so the own reach goes first.
  const second = helperAt(world, picker.entity, picker.zoneId);
  const fetched = new Set<EntityId>();
  for (const drop of ground) {
    if (failed?.has(drop.entity)) continue;
    if (drop.zoneId !== picker.zoneId) continue;
    const distance = Math.hypot(drop.x - picker.x, drop.z - picker.z);
    const isFetched =
      distance > radius &&
      second !== null &&
      Math.hypot(drop.x - second.x, drop.z - second.z) <= HELPER_REACH_M;
    if (distance > radius && !isFetched) continue;
    const loot = world.get(drop.entity, Loot);
    if (!loot || loot.claimMutationId !== null) continue;
    if (isFetched && !isOwnProtected(loot, picker.characterId, clock.nowMs)) continue;
    if (isFetched) fetched.add(drop.entity);
    if (!mayPickUp(loot, picker.characterId, clock.nowMs)) continue;
    candidates.push({ entity: drop.entity, distance });
  }
  if (candidates.length === 0) return;
  candidates.sort((a, b) => a.distance - b.distance || a.entity - b.entity);
  const { autoFullNotified } = lootStateOf(world);
  for (const { entity: lootId } of candidates) {
    const loot = world.require(lootId, Loot);
    const ops = planGrant(ctx, picker.entity, [{ itemId: loot.itemId, qty: loot.qty }]);
    if (ops) {
      // One claim per player per tick; a refused request (cannot happen while not busy) ends the
      // turn as well, the next tick tries again.
      claimDrop(ctx, picker, lootId, loot, ops, {
        auto: true,
        ...(second && fetched.has(lootId) ? { helper: second.helper } : {}),
      });
      return;
    }
    let notified = autoFullNotified.get(picker.entity);
    if (notified?.has(lootId)) continue;
    if (!notified) {
      notified = new Set();
      autoFullNotified.set(picker.entity, notified);
    }
    notified.add(lootId);
    bus.emit('loot.pickup_failed', {
      entity: picker.entity,
      lootId,
      reason: LOOT_ERRORS.inventory_full,
      auto: true,
    });
  }
}
