import { resolveAttack } from '@ronnage/shared';
import { profiled, type EntityId, type SimContext, type SystemDef } from '../../core';
import { MovePath, planMove, stopMoving } from '../movement';
import { InZone, Position } from '../spatial';
import { applyDamage, CombatStats, Dead, Health, markInCombat } from '../vitals';
import { COMBAT_MODULE_ID, distanceXZ, stopAutoAttack } from './api';
import { AutoAttack, SwingTimer } from './components';
import { COMBAT_SECTION } from './types';

/** `planMove` failure that means "try again later" (path-search budgets, ADR 0008). */
const BUSY = 'busy';

/**
 * One swing of `src` at `dst` (M3.md §5.4): always three rng draws (miss, crit, variance) in this
 * order, `resolveAttack`, `combat.attack_resolved` BEFORE `applyDamage`, then the SwingTimer.
 */
function swing(ctx: SimContext, src: EntityId, dst: EntityId, stats: CombatStats): void {
  const { world, rng, bus, clock, content } = ctx;
  const rolls = { miss: rng.next(), crit: rng.next(), variance: rng.next() };
  const pdef = world.get(dst, CombatStats)?.pdef ?? 0;
  // M4: players carry their own crit chance (derivePlayerStats); mobs use the balance value.
  const rules = content.balance.combat;
  const critRules =
    stats.critChance === undefined ? rules : { ...rules, crit_chance: stats.critChance };
  const outcome = resolveAttack({ patk: stats.patk }, { pdef }, rolls, critRules);
  const hp = world.get(dst, Health)?.hp ?? 0;
  const killed = !outcome.miss && outcome.dmg >= hp;
  bus.emit('combat.attack_resolved', {
    src,
    dst,
    dmg: outcome.dmg,
    crit: outcome.crit,
    miss: outcome.miss,
    killed,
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
  const stats = world.get(attacker, CombatStats);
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
  const reach = stats.attackRange + rules.range_tolerance_m;
  if (d <= reach) {
    // Any running path ends in reach: the combat approach, and also an own `move_to` path when
    // the attack was started while walking (that path does not cancel the attack).
    if (world.has(attacker, MovePath)) stopMoving(ctx, attacker, 'halted');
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
  const offset = Math.max(0, stats.attackRange - rules.approach_margin_m);
  const goal =
    d > 0
      ? {
          x: targetPosition.x + ((position.x - targetPosition.x) / d) * offset,
          z: targetPosition.z + ((position.z - targetPosition.z) / d) * offset,
        }
      : { x: targetPosition.x, z: targetPosition.z };
  const result = planMove(ctx, attacker, goal, {
    seq: attack.seq,
    by: COMBAT_MODULE_ID,
    maxPathLengthM: rules.max_chase_path_m,
  });
  const repathAtMs = now + rules.repath_interval_ms;
  if (result.ok) {
    if (world.has(attacker, AutoAttack)) {
      world.add(attacker, AutoAttack, { ...world.require(attacker, AutoAttack), repathAtMs, goal });
    }
  } else if (result.reason === BUSY) {
    world.add(attacker, AutoAttack, { ...attack, repathAtMs, goal: null });
  } else {
    stopAutoAttack(ctx, attacker, 'target_lost');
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
