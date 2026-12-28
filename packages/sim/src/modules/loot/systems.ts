import type { SimContext, SystemDef } from '../../core';
import { isMoving, isWalkingOffGround, MovePath, stopMoving } from '../movement';
import { Position } from '../spatial';
import { Mob } from '../spawn';
import { Dead, Health, isInCombat } from '../vitals';
import { DamageTally, Loot, LootApproach } from './components';
import { removeLoot } from './drops';
import { distanceTo, dropInZone, pickUpDrop, resolvePicker } from './pickup';
import { lootStateOf } from './state';
import { forgetHealed } from './tally';
import { LOOT_ERRORS, LOOT_MODULE_ID, type LootError } from './types';

/**
 * `loot.approach` (phase `update`, order 20, after `movement.advance` and `combat.update`): a player with
 * `LootApproach` within `pickup_range_m` of its drop picks it up (same checks as the command,
 * failures as `loot.pickup_failed`); a vanished drop → `not_found`; a walk that ended out of range
 * → `out_of_range` (M5.md §4.3 "Approach").
 */
export const approachSystem: SystemDef = {
  id: 'loot.approach',
  phase: 'update',
  order: 20,
  run(ctx) {
    const { world, content, bus } = ctx;
    const range = content.balance.loot.pickup_range_m;
    for (const entity of world.query(LootApproach)) {
      const approach = world.require(entity, LootApproach);
      const failed = (reason: LootError): void => {
        world.remove(entity, LootApproach);
        if (world.get(entity, MovePath)?.by === LOOT_MODULE_ID) stopMoving(ctx, entity, 'halted');
        bus.emit('loot.pickup_failed', { entity, lootId: approach.lootId, reason });
      };
      const picker = resolvePicker(ctx, entity);
      if (typeof picker === 'string') {
        failed(picker);
        continue;
      }
      const loot = dropInZone(ctx, picker, approach.lootId);
      if (!loot) {
        failed(LOOT_ERRORS.not_found);
        continue;
      }
      if (distanceTo(ctx, picker, approach.lootId) <= range) {
        // M4.18: a step further when the walk would end on ground that hurts.
        const drop = world.require(approach.lootId, Position);
        const inReach = (p: { x: number; z: number }) =>
          Math.hypot(p.x - drop.x, p.z - drop.z) <= range;
        if (isWalkingOffGround(ctx, entity, inReach)) continue;
        world.remove(entity, LootApproach);
        if (world.get(entity, MovePath)?.by === LOOT_MODULE_ID) {
          stopMoving(ctx, entity, 'arrived');
        }
        const result = pickUpDrop(ctx, picker, approach.lootId, loot, {
          seq: approach.seq,
          approach: false,
        });
        if (!result.ok) {
          bus.emit('loot.pickup_failed', {
            entity,
            lootId: approach.lootId,
            reason: result.reason as LootError,
          });
        }
        continue;
      }
      if (!isMoving(world, entity)) failed(LOOT_ERRORS.out_of_range);
    }
  },
};

/**
 * `loot.expire` (phase `post_update`): emits `loot.unprotected` when `protectUntilMs` passed (once),
 * `loot.expiring` at `despawnAtMs − balance.loot.expiry_warning_s` (once, M4.10) and removes
 * unclaimed drops at `despawnAtMs` (`loot.removed` despawned; a claimed drop waits for its commit); clears the `DamageTally` of living mobs back at full health and out of combat.
 */
export const expireSystem: SystemDef = {
  id: 'loot.expire',
  phase: 'post_update',
  order: 5,
  run(ctx) {
    const { world, bus, clock, content } = ctx;
    const now = clock.nowMs;
    const warningMs = content.balance.loot.expiry_warning_s * 1000;
    for (const entity of world.query(Loot)) {
      let loot = world.require(entity, Loot);
      if (!loot.protectionEnded && now >= loot.protectUntilMs) {
        loot = { ...loot, protectionEnded: true };
        world.add(entity, Loot, loot);
        bus.emit('loot.unprotected', { entity });
      }
      // M4.10 (ADR 0035 §4): once, before a possible removal in the same tick; claimed drops too.
      if (!loot.expiryWarned && now >= loot.despawnAtMs - warningMs) {
        loot = { ...loot, expiryWarned: true };
        world.add(entity, Loot, loot);
        bus.emit('loot.expiring', { entity });
      }
      if (now >= loot.despawnAtMs && loot.claimMutationId === null) {
        removeLoot(ctx, entity, 'despawned');
      }
    }
    clearSettledTallies(ctx);
  },
};

/**
 * Healed damage no longer counts for the loot rights (M4.13: regeneration takes the claims back
 * bit by bit); a mob that healed up and left combat starts a new fight without a tally. Also
 * records every mob's HP at the end of the tick (regen and leash resets happen before hits of
 * the next tick are tallied).
 */
function clearSettledTallies(ctx: SimContext): void {
  const { world } = ctx;
  const { lastHp } = lootStateOf(world);
  for (const entity of world.query(Mob, Health)) {
    const { hp, maxHp } = world.require(entity, Health);
    const last = lastHp.get(entity);
    // Neither struck nor healed since: nearly every creature in every tick.
    if (last === hp) continue;
    forgetHealed(world, entity, last ?? maxHp, hp, maxHp);
    lastHp.set(entity, hp);
  }
  for (const entity of world.query(DamageTally, Mob, Health)) {
    if (world.has(entity, Dead)) continue;
    const health = world.require(entity, Health);
    if (health.hp >= health.maxHp && !isInCombat(ctx, entity)) world.remove(entity, DamageTally);
  }
}
