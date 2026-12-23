import { resolveAttack } from '@ronnage/shared';
import { profiled, type EntityId, type SimContext, type SystemDef } from '../../core';
import {
  MOVEMENT_ERRORS,
  MovePath,
  planMove,
  steerVelocityOf,
  stopMoving,
  stopSteering,
} from '../movement';
import { InZone, Position } from '../spatial';
import {
  applyDamage,
  Dead,
  effectiveCombatStats,
  Health,
  lethalHit,
  markInCombat,
  type CombatStats,
} from '../vitals';
import { COMBAT_MODULE_ID, distanceXZ, reachOf, stopAutoAttack } from './api';
import { AutoAttack, SwingTimer } from './components';
import { COMBAT_SECTION } from './types';

/** `planMove` failure that means "try again later" (path-search budgets, ADR 0008). */
const BUSY = 'busy';
/**
 * M4.6: `planMove` failures of a lead goal in front of a steering target (into a wall, off the
 * zone, behind water) after which the chase retries once with the standing-target goal.
 */
const LEAD_RETRY_REASONS: ReadonlySet<string> = new Set([
  MOVEMENT_ERRORS.blocked,
  MOVEMENT_ERRORS.out_of_bounds,
  MOVEMENT_ERRORS.unreachable,
]);

/** `planMove` failures that keep the attack and try the approach again later. */
const KEEP_ATTACK_REASONS: ReadonlySet<string> = new Set([BUSY, MOVEMENT_ERRORS.immobile]);

/** M4.13: `planMove` failures that prove there is no (short enough) way to the target. */
const UNREACHABLE_REASONS: ReadonlySet<string> = new Set([
  MOVEMENT_ERRORS.unreachable,
  MOVEMENT_ERRORS.detour,
  MOVEMENT_ERRORS.blocked,
]);

/**
 * One swing of `src` at `dst` (M3.md §5.4): always three rng draws (miss, crit, variance) in this
 * order, `resolveAttack`, `combat.attack_resolved` BEFORE `applyDamage`, then the SwingTimer.
 * M7 (ADR 0031 §8): `stats` are the attacker's effective stats and the defender's `pdef` comes from
 * `effectiveCombatStats` too, so buffs and debuffs change auto-attacks (and the swing interval).
 */
function swing(ctx: SimContext, src: EntityId, dst: EntityId, stats: CombatStats): void {
  const { world, rng, bus, clock, content } = ctx;
  const rolls = { miss: rng.next(), crit: rng.next(), variance: rng.next() };
  const pdef = effectiveCombatStats(ctx, dst)?.pdef ?? 0;
  // M4: players carry their own crit chance (derivePlayerStats); mobs use the balance value.
  const rules = content.balance.combat;
  const critRules =
    stats.critChance === undefined ? rules : { ...rules, crit_chance: stats.critChance };
  // M4.15: `lethalHit` (staff one-hit mode) never draws from the rng.
  const outcome = lethalHit(
    ctx,
    src,
    dst,
    resolveAttack({ patk: stats.patk }, { pdef }, rolls, critRules),
  );
  bus.emit('combat.attack_resolved', {
    src,
    dst,
    dmg: outcome.dmg,
    crit: outcome.crit,
    miss: outcome.miss,
    killed: outcome.killed,
  });
  if (outcome.miss) {
    markInCombat(ctx, src);
    markInCombat(ctx, dst);
  } else {
    applyDamage(ctx, dst, outcome.dmg, src);
  }
  if (world.exists(src)) {
    world.add(src, SwingTimer, { readyAtMs: clock.nowMs + 1000 / stats.atkSpeed });
  }
}

/**
 * The point `lead` metres along the polyline from `from` through `waypoints` (the last waypoint
 * when the polyline is shorter): where a walking target will be after `lead` metres.
 */
function leadPoint(
  from: { x: number; z: number },
  waypoints: readonly { x: number; z: number }[],
  lead: number,
): { x: number; z: number } {
  let x = from.x;
  let z = from.z;
  let left = lead;
  for (const w of waypoints) {
    const dx = w.x - x;
    const dz = w.z - z;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d >= left) {
      return d > 0 ? { x: x + (dx / d) * left, z: z + (dz / d) * left } : { x, z };
    }
    x = w.x;
    z = w.z;
    left -= d;
  }
  return { x, z };
}

/** Runs one auto-attack (M3.md §5.4 steps 1-3). Re-reads every component. */
function updateAttacker(ctx: SimContext, attacker: EntityId): void {
  const { world, clock, content } = ctx;
  const rules = content.balance.combat;
  const now = clock.nowMs;
  const attack = world.get(attacker, AutoAttack);
  if (!attack) return; // stopped earlier in this run (a kill, a death)
  if (world.has(attacker, Dead)) {
    stopAutoAttack(ctx, attacker, 'attacker_died');
    return;
  }
  const position = world.get(attacker, Position);
  const inZone = world.get(attacker, InZone);
  // M7: effective stats (buffs/debuffs of `effects` applied); attackRange is never modified.
  const stats = effectiveCombatStats(ctx, attacker);
  const target = attack.target;
  // 1. target validity
  const targetPosition = world.exists(target) ? world.get(target, Position) : undefined;
  const targetZone = world.exists(target) ? world.get(target, InZone) : undefined;
  if (
    !position ||
    !inZone ||
    !stats ||
    !targetPosition ||
    !targetZone ||
    !world.has(target, Health) ||
    targetZone.zoneId !== inZone.zoneId
  ) {
    stopAutoAttack(ctx, attacker, 'target_lost');
    return;
  }
  const d = distanceXZ(position, targetPosition);
  if (d > rules.max_target_distance_m) {
    stopAutoAttack(ctx, attacker, 'target_lost');
    return;
  }
  if (world.has(target, Dead)) {
    stopAutoAttack(ctx, attacker, 'target_died');
    return;
  }
  // 2. in reach: halt, face, swing
  const reach = reachOf(stats, ctx);
  if (d <= reach) {
    // Any running path ends in reach: the combat approach, and also an own `move_to` path when
    // the attack was started while walking (that path does not cancel the attack).
    if (world.has(attacker, MovePath)) stopMoving(ctx, attacker, 'halted');
    // M4.6 review fix: never swing while steering (defence in depth; the attack start already
    // ended it and a new intent cancels the attack).
    stopSteering(ctx, attacker, 'superseded');
    if (d > 0) {
      const heading = Math.atan2(targetPosition.x - position.x, targetPosition.z - position.z);
      const current = world.require(attacker, Position);
      if (current.heading !== heading) {
        world.add(attacker, Position, { x: current.x, z: current.z, heading });
      }
    }
    const timer = world.get(attacker, SwingTimer);
    if (!timer || now >= timer.readyAtMs) swing(ctx, attacker, target, stats);
    return;
  }
  // 3. out of reach: approach. No combat path running (first plan, arrived, own path halted) ->
  //    plan now, unless the last attempt was `busy` (goal null + repathAtMs ahead = retry later).
  //    A running combat path is re-planned at most every repath_interval_ms and only when the
  //    target moved more than repath_min_shift_m from its goal.
  const combatPath = world.get(attacker, MovePath)?.by === COMBAT_MODULE_ID;
  if (combatPath) {
    if (now < attack.repathAtMs) return;
    if (
      attack.goal !== null &&
      distanceXZ(attack.goal, targetPosition) <= rules.repath_min_shift_m
    ) {
      return;
    }
  } else if (attack.goal === null && now < attack.repathAtMs) {
    return;
  }
  // M4.5 (ADR 0016): a walking target is chased at the point of its own path where it will be
  // one repath interval from now (no stand-off offset). Aiming at its stale position, short of it,
  // made the attacker arrive behind a target that walks straight away, waste the arrival tick and
  // stay out of reach whatever its speed; the reach check above halts the chase in time anyway.
  const targetPath = world.get(target, MovePath);
  // M4.6 (ADR 0022): a steering target has no path; it is led by its steering velocity over the
  // same repath interval. A lead goal that cannot be planned (wall, zone edge, other region) falls
  // back to the standing-target goal once.
  const steer = targetPath ? null : steerVelocityOf(world, target);
  const offset = Math.max(0, stats.attackRange - rules.approach_margin_m);
  const standingGoal =
    d > 0
      ? {
          x: targetPosition.x + ((position.x - targetPosition.x) / d) * offset,
          z: targetPosition.z + ((position.z - targetPosition.z) / d) * offset,
        }
      : { x: targetPosition.x, z: targetPosition.z };
  let goal: { x: number; z: number };
  if (targetPath) {
    goal = leadPoint(
      targetPosition,
      targetPath.waypoints,
      (targetPath.speed * rules.repath_interval_ms) / 1000,
    );
  } else if (steer) {
    const leadS = rules.repath_interval_ms / 1000;
    goal = { x: targetPosition.x + steer.vx * leadS, z: targetPosition.z + steer.vz * leadS };
  } else {
    goal = standingGoal;
  }
  const chase = { seq: attack.seq, by: COMBAT_MODULE_ID, maxPathLengthM: rules.max_chase_path_m };
  let result = planMove(ctx, attacker, goal, chase);
  if (steer && !result.ok && LEAD_RETRY_REASONS.has(result.reason)) {
    goal = standingGoal;
    result = planMove(ctx, attacker, goal, chase);
  }
  // M4.13 (M4.13.md §2.5): the stand-off point (or the lead point of a walking target, e.g. a scared
  // mob) may lie in a wall or behind a detour although the target itself can be reached: the approach
  // retries once with the target's own position before the attack is given up.
  if (!result.ok && !KEEP_ATTACK_REASONS.has(result.reason)) {
    const searched = result.reason === MOVEMENT_ERRORS.detour;
    goal = { x: targetPosition.x, z: targetPosition.z };
    result = planMove(ctx, attacker, goal, chase);
    // The first search already spent the credit: `busy` would repeat both searches for ever.
    if (searched && !result.ok && result.reason === BUSY) {
      result = { ok: false, reason: MOVEMENT_ERRORS.detour };
    }
  }
  const repathAtMs = now + rules.repath_interval_ms;
  if (result.ok) {
    if (world.has(attacker, AutoAttack)) {
      world.add(attacker, AutoAttack, { ...world.require(attacker, AutoAttack), repathAtMs, goal });
    }
  } else if (KEEP_ATTACK_REASONS.has(result.reason)) {
    // M7: a rooted attacker (`Immobile` by `effects`) keeps its attack and retries like `busy`.
    world.add(attacker, AutoAttack, { ...attack, repathAtMs, goal: null });
  } else {
    stopAutoAttack(ctx, attacker, 'target_lost', {
      unreachable: UNREACHABLE_REASONS.has(result.reason),
    });
  }
}

/**
 * `combat.update` (update, order 10 = after `movement.advance`): for every AutoAttack ascending:
 * validate, approach via `planMove` (by `combat`) or halt in range, face the target and swing when
 * the SwingTimer is ready (rolls -> `resolveAttack` -> `combat.attack_resolved` -> `applyDamage`).
 * Exact rules: M3.md §5.4.
 */
export const combatSystem: SystemDef = {
  id: 'combat.update',
  phase: 'update',
  order: 10,
  run(ctx) {
    profiled(ctx, COMBAT_SECTION, () => {
      for (const attacker of ctx.world.query(AutoAttack)) updateAttacker(ctx, attacker);
    });
  },
};
