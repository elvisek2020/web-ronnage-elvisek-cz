import type { CommandResult, EntityId, SimContext, World } from '../../core';
import { mayMeet } from '../aoi';
import { isMoveHeld, MovePath, stopMoving, stopSteering } from '../movement';
import { InZone, Position } from '../spatial';
import {
  CombatStats,
  Dead,
  effectiveCombatStats,
  Faction,
  Health,
  isAlive,
  Rising,
} from '../vitals';
import { AutoAttack, SwingTimer, Target } from './components';
import { COMBAT_ERRORS, type AutoAttackStopReason } from './types';

/** Module id stored in `MovePath.by` for approach paths. */
export const COMBAT_MODULE_ID = 'combat';

/** @internal Centre-to-centre distance in the XZ plane. */
export function distanceXZ(a: { x: number; z: number }, b: { x: number; z: number }): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  return Math.sqrt(dx * dx + dz * dz);
}

/**
 * @internal The swing reach of `attacker` (M3.md §5.4 step 2): its effective `attackRange` (M7:
 * never modified by effects) + `balance.combat.range_tolerance_m`. Shared by `combat.update` and
 * the M4.9 seated check of `startAutoAttack`, so both agree on "in reach".
 */
export function reachOf(stats: CombatStats, ctx: Pick<SimContext, 'content'>): number {
  return stats.attackRange + ctx.content.balance.combat.range_tolerance_m;
}

/**
 * M4.9 (docs/milestones/M4.9.md §4.3): true when `target` is within `reachOf(attacker)`
 * now, i.e. the attack needs no approach path. False when a position or the stats are missing.
 */
export function isInReach(ctx: SimContext, attacker: EntityId, target: EntityId): boolean {
  const { world } = ctx;
  const stats = effectiveCombatStats(ctx, attacker);
  const from = world.exists(attacker) ? world.get(attacker, Position) : undefined;
  const to = world.exists(target) ? world.get(target, Position) : undefined;
  if (!stats || !from || !to) return false;
  return distanceXZ(from, to) <= reachOf(stats, ctx);
}

/** Which checks of M3.md §5.4 to run (`target` skips faction and target-dead). */
interface CheckOptions {
  faction: boolean;
  targetDead: boolean;
}

/**
 * @internal Shared validation of `combat.target`, `combat.attack` and `startAutoAttack`
 * (M3.md §5.4; numbering with step 2 = payload): 1 actor, 3 actor dead, 4 target, 5 faction,
 * 6 distance, 7 target dead. Returns the failure reason or null.
 */
export function checkTarget(
  world: World,
  maxDistance: number,
  attacker: EntityId,
  target: EntityId,
  options: CheckOptions,
): string | null {
  // 1. attacker
  if (!world.exists(attacker)) return COMBAT_ERRORS.invalid_actor;
  const position = world.get(attacker, Position);
  const inZone = world.get(attacker, InZone);
  if (!position || !inZone || !world.has(attacker, Health) || !world.has(attacker, CombatStats)) {
    return COMBAT_ERRORS.invalid_actor;
  }
  // 3. attacker dead
  if (world.has(attacker, Dead)) return COMBAT_ERRORS.dead;
  // 4. target. R2.4: a private one that belongs to somebody else is not there at all.
  if (!Number.isInteger(target) || !world.exists(target)) return COMBAT_ERRORS.not_found;
  if (!mayMeet(world, attacker, target)) return COMBAT_ERRORS.not_found;
  const targetPosition = world.get(target, Position);
  const targetZone = world.get(target, InZone);
  if (
    !targetPosition ||
    !targetZone ||
    !world.has(target, Health) ||
    targetZone.zoneId !== inZone.zoneId
  ) {
    return COMBAT_ERRORS.not_found;
  }
  // 5. faction
  if (options.faction) {
    const own = world.get(attacker, Faction);
    const other = world.get(target, Faction);
    if (!own || !other || own.id === other.id || target === attacker) {
      return world.has(target, Rising) ? COMBAT_ERRORS.not_risen : COMBAT_ERRORS.not_attackable;
    }
  }
  // 6. distance
  if (distanceXZ(position, targetPosition) > maxDistance) return COMBAT_ERRORS.out_of_range;
  // 7. target dead
  if (options.targetDead && world.has(target, Dead)) return COMBAT_ERRORS.target_dead;
  return null;
}

/**
 * Starts (or retargets) the auto-attack of `attacker` on `target` (M3.md §5.4): the checks of
 * `combat.attack` steps 1 and 3-7, then sets Target + AutoAttack and emits
 * `combat.auto_attack_started` (not when it already attacks that target). M4.6: ends the
 * attacker's active keyboard steering (`superseded`). Used by the `attack`
 * command (players) and by `ai` (mobs, seq 0).
 *
 * M4.9 (ADR 0025 addendum, M4.9.md §4.3): an attacker held in place (`isMoveHeld`: seated) whose
 * target is out of reach (`isInReach`) is refused with `held` right after the checks and before
 * any change (steering, Target, AutoAttack, events), so the character stays seated. In reach the
 * attack starts as before and `combat.auto_attack_started` stands it up (`action`). Mobs never
 * have `MoveHold`.
 */
export function startAutoAttack(
  ctx: SimContext,
  attacker: EntityId,
  target: EntityId,
  options: { seq?: number } = {},
): CommandResult {
  const { world, bus, content } = ctx;
  const failure = checkTarget(
    world,
    content.balance.combat.max_target_distance_m,
    attacker,
    target,
    { faction: true, targetDead: true },
  );
  if (failure) return { ok: false, reason: failure };
  // M4.9: seated and out of reach = the attack would need an approach path: stand up first.
  if (isMoveHeld(world, attacker) && !isInReach(ctx, attacker, target)) {
    return { ok: false, reason: COMBAT_ERRORS.held };
  }
  const seq = options.seq ?? 0;
  // M4.6 review fix (security-1): an attack and keyboard steering are mutually exclusive own
  // intents. A new steering intent cancels the attack (subscriptions), and an accepted attack
  // ends active steering (`superseded`), also when the target is already in reach.
  stopSteering(ctx, attacker, 'superseded');
  world.add(attacker, Target, { entity: target });
  const current = world.get(attacker, AutoAttack);
  if (current && current.target === target) {
    // Same target: no event. A new seq re-plans the approach with that seq (client "newest intent").
    if (current.seq !== seq)
      world.add(attacker, AutoAttack, { ...current, seq, repathAtMs: 0, goal: null });
    return { ok: true };
  }
  world.add(attacker, AutoAttack, { target, seq, repathAtMs: 0, goal: null });
  bus.emit('combat.auto_attack_started', { entity: attacker, target });
  return { ok: true };
}

/**
 * Ends the auto-attack (if any): removes AutoAttack, stops an approach path planned by `combat`
 * (`stopMoving`, only when `MovePath.by === 'combat'`), emits `combat.auto_attack_stopped`.
 * Returns false when it was not attacking. Target stays selected. M4.13: `unreachable` marks a chase
 * that ended because there is no way to the target.
 */
export function stopAutoAttack(
  ctx: SimContext,
  attacker: EntityId,
  reason: AutoAttackStopReason,
  options: { unreachable?: boolean } = {},
): boolean {
  const { world, bus } = ctx;
  if (!world.exists(attacker)) return false;
  const current = world.get(attacker, AutoAttack);
  if (!current) return false;
  world.remove(attacker, AutoAttack);
  if (world.get(attacker, MovePath)?.by === COMBAT_MODULE_ID) stopMoving(ctx, attacker, 'halted');
  bus.emit('combat.auto_attack_stopped', {
    entity: attacker,
    target: current.target,
    reason,
    ...(options.unreachable === true ? { unreachable: true as const } : {}),
  });
  return true;
}

/** The entity being auto-attacked by `attacker`, or null. */
export function autoAttackTargetOf(world: World, attacker: EntityId): EntityId | null {
  if (!world.exists(attacker)) return null;
  return world.get(attacker, AutoAttack)?.target ?? null;
}

/** True when some entity is auto-attacking `entity` (also while it still approaches). */
export function isAutoAttacked(world: World, entity: EntityId): boolean {
  for (const attacker of world.query(AutoAttack)) {
    if (world.get(attacker, AutoAttack)?.target === entity) return true;
  }
  return false;
}

/**
 * @internal Fight source of `vitals` (`registerFightSource`): something alive attacks `entity` (also while it only comes
 * closer), or `entity` attacks something alive.
 */
export function isAttackOn(world: World, entity: EntityId): boolean {
  return world.query(AutoAttack).some((attacker) => {
    const target = world.get(attacker, AutoAttack)?.target;
    if (attacker === entity) return target !== undefined && isAlive(world, target);
    return target === entity && isAlive(world, attacker);
  });
}

/**
 * M7 (ADR 0031): the next auto-attack swing of `entity` happens no earlier than `untilMs`
 * (`SwingTimer.readyAtMs` = max(current, untilMs)). Used by `skills` so a completed cast and an
 * instant skill do not overlap with a swing in the same tick. No event. FINAL CONTRACT (designer).
 */
export function delaySwing(ctx: SimContext, entity: EntityId, untilMs: number): void {
  const { world } = ctx;
  if (!world.exists(entity) || !Number.isFinite(untilMs)) return;
  const readyAtMs = Math.max(world.get(entity, SwingTimer)?.readyAtMs ?? 0, untilMs);
  world.add(entity, SwingTimer, { readyAtMs });
}
