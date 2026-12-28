/**
 * Pickup rules shared by `loot.pickup`, `loot.pickup_nearest` and the `loot.approach` system
 * (docs/milestones/M5.md §4.3, numbered steps). A pickup in range CLAIMS the drop and requests the
 * inventory mutation; the drop disappears only when the DB committed it (`inventory.committed`).
 */
import type { CommandResult, EntityId, SimContext } from '../../core';
import { inventoryOf, isInventoryBusy, planGrant, requestMutation } from '../inventory';
import { MOVEMENT_ERRORS, MovePath, planMove, stopMoving } from '../movement';
import { Player } from '../presence';
import { InZone, Position } from '../spatial';
import { Dead } from '../vitals';
import { lootOf, mayPickUp } from './api';
import { Loot, LootApproach } from './components';
import { LOOT_ERRORS, LOOT_MODULE_ID, type LootError } from './types';

/** The picker after step 1. */
export interface Picker {
  entity: EntityId;
  characterId: string;
  zoneId: string;
  x: number;
  z: number;
}

/** Step 1 (actor part): a loaded player with Position + InZone; `dead` when Dead. */
export function resolvePicker(ctx: SimContext, actor: EntityId | null): Picker | LootError {
  const { world } = ctx;
  if (actor === null || !world.exists(actor)) return LOOT_ERRORS.invalid_actor;
  const player = world.get(actor, Player);
  const position = world.get(actor, Position);
  const inZone = world.get(actor, InZone);
  if (!player || !position || !inZone || !inventoryOf(world, actor)) {
    return LOOT_ERRORS.invalid_actor;
  }
  if (world.has(actor, Dead)) return LOOT_ERRORS.dead;
  return {
    entity: actor,
    characterId: player.characterId,
    zoneId: inZone.zoneId,
    x: position.x,
    z: position.z,
  };
}

/** Distance in the XZ plane between the picker and a drop entity. */
export function distanceTo(ctx: SimContext, picker: Picker, loot: EntityId): number {
  const p = ctx.world.require(loot, Position);
  return Math.hypot(p.x - picker.x, p.z - picker.z);
}

/** Step 2: the drop exists with `Loot` in the picker's zone. */
export function dropInZone(ctx: SimContext, picker: Picker, lootId: number): Loot | undefined {
  const { world } = ctx;
  if (!Number.isInteger(lootId) || lootId < 1) return undefined;
  const loot = lootOf(world, lootId);
  if (!loot || !world.has(lootId, Position)) return undefined;
  return world.get(lootId, InZone)?.zoneId === picker.zoneId ? loot : undefined;
}

/** Planned bag operations of a pickup (`planGrant` result). */
export type PickupOps = NonNullable<ReturnType<typeof planGrant>>;

/**
 * Step 7: claim the drop – `requestMutation` (reason `loot`), `claimMutationId`, `loot.claimed`.
 * A manual claim ends any approach of the picker (the new pickup replaces it). M4.10: the automatic
 * pickup (`{auto: true}`) claims through the same path, marks the drop `claimAuto` and never
 * touches the picker's movement, approach, attack, cast or sitting (ADR 0035 §1).
 */
export function claimDrop(
  ctx: SimContext,
  picker: Picker,
  lootId: EntityId,
  loot: Loot,
  ops: PickupOps,
  options: { auto: boolean; helper?: EntityId } = { auto: false },
): CommandResult {
  const { world, bus } = ctx;
  const requested = requestMutation(ctx, picker.entity, {
    reason: 'loot',
    ops,
    loot: { lootId },
    gained: [{ itemId: loot.itemId, qty: loot.qty }],
    // M4.10 (review correctness-1): an automatic claim yields to player intents (deferred).
    ...(options.auto ? { background: true as const } : {}),
  });
  if (!requested.ok) return { ok: false, reason: requested.reason };
  world.add(lootId, Loot, {
    ...loot,
    claimMutationId: requested.mutationId,
    claimAuto: options.auto,
  });
  if (options.auto) {
    bus.emit('loot.claimed', {
      entity: lootId,
      by: picker.entity,
      mutationId: requested.mutationId,
      auto: true,
      ...(options.helper === undefined ? {} : { helper: options.helper }),
    });
    return { ok: true };
  }
  endApproach(ctx, picker.entity);
  bus.emit('loot.claimed', { entity: lootId, by: picker.entity, mutationId: requested.mutationId });
  return { ok: true };
}

/** Removes the picker's `LootApproach` and stops the walk it planned (if still walking it). */
export function endApproach(ctx: SimContext, entity: EntityId): void {
  const { world } = ctx;
  if (!world.exists(entity) || !world.has(entity, LootApproach)) return;
  world.remove(entity, LootApproach);
  if (world.get(entity, MovePath)?.by === LOOT_MODULE_ID) stopMoving(ctx, entity, 'halted');
}

/**
 * Steps 3–9 for a drop that passed step 2. `approach` false (arrival of an approach): out of range
 * is `out_of_range` instead of a new walk. M4.9: step 8 answers `held` instead of `unreachable`
 * when `planMove` refused the walk because the picker sits (`MoveHold`); a pickup in range (step 7)
 * needs no movement and keeps the picker seated.
 */
export function pickUpDrop(
  ctx: SimContext,
  picker: Picker,
  lootId: EntityId,
  loot: Loot,
  options: { seq: number; approach: boolean },
): CommandResult {
  const { world, content, clock } = ctx;
  const rules = content.balance.loot;
  // 3. rights
  if (!mayPickUp(loot, picker.characterId, clock.nowMs)) {
    return { ok: false, reason: LOOT_ERRORS.not_owner };
  }
  // 4. claimed by a pending pickup
  if (loot.claimMutationId !== null) return { ok: false, reason: LOOT_ERRORS.claimed };
  // 5. one pending inventory mutation at a time
  if (isInventoryBusy(world, picker.entity)) return { ok: false, reason: LOOT_ERRORS.busy };
  // 6. bag space
  const ops = planGrant(ctx, picker.entity, [{ itemId: loot.itemId, qty: loot.qty }]);
  if (!ops) return { ok: false, reason: LOOT_ERRORS.inventory_full };
  const distance = distanceTo(ctx, picker, lootId);
  // 7. in range: claim
  if (distance <= rules.pickup_range_m) return claimDrop(ctx, picker, lootId, loot, ops);
  // 8. walk there first
  if (options.approach && distance <= rules.approach_max_m) {
    const target = world.require(lootId, Position);
    const planned = planMove(
      ctx,
      picker.entity,
      { x: target.x, z: target.z },
      { seq: options.seq, by: LOOT_MODULE_ID },
    );
    // M4.9 (M4.9.md §4.4): a seated picker is held in place (`MoveHold`): stand up first.
    if (!planned.ok) {
      const reason =
        planned.reason === MOVEMENT_ERRORS.held ? LOOT_ERRORS.held : LOOT_ERRORS.unreachable;
      return { ok: false, reason };
    }
    world.add(picker.entity, LootApproach, { lootId, seq: options.seq });
    return { ok: true };
  }
  // 9. too far
  return { ok: false, reason: LOOT_ERRORS.out_of_range };
}

/**
 * `loot.pickup_nearest` candidates: drops in the picker's zone within `nearest_radius_m` that the
 * picker may take and nobody claimed, nearest first (distance, then entity id).
 */
export function nearestCandidates(ctx: SimContext, picker: Picker): EntityId[] {
  const { world, content, clock } = ctx;
  const radius = content.balance.loot.nearest_radius_m;
  const found: Array<{ entity: EntityId; distance: number }> = [];
  for (const entity of world.query(Loot, Position, InZone)) {
    if (world.require(entity, InZone).zoneId !== picker.zoneId) continue;
    const loot = world.require(entity, Loot);
    if (loot.claimMutationId !== null || !mayPickUp(loot, picker.characterId, clock.nowMs)) {
      continue;
    }
    const distance = distanceTo(ctx, picker, entity);
    if (distance <= radius) found.push({ entity, distance });
  }
  return found.sort((a, b) => a.distance - b.distance || a.entity - b.entity).map((f) => f.entity);
}
