import { resolveAttack } from '@ronnage/shared';
import { profiled, type EntityId, type SimContext, type SystemDef } from '../../core';
import {
  isDashing,
  isWalkingOffGround,
  MovePath,
  stopMoving,
  stopSteering,
  turnTo,
} from '../movement';
import { InZone, Position } from '../spatial';
import {
  applyDamage,
  Dead,
  effectiveCombatStats,
  Health,
  isBlowSwallowed,
  lethalHit,
  markInCombat,
  swallowDamage,
  type CombatStats,
} from '../vitals';
import { isAttackHeld, planApproach } from './approach';
import { COMBAT_MODULE_ID, delaySwing, distanceXZ, reachOf, stopAutoAttack } from './api';
import { AutoAttack, SwingTimer } from './components';
import { COMBAT_SECTION } from './types';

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
  // P6: asked before the shield, and only by a blow that hits.
  const isSwallowed = !outcome.miss && outcome.dmg > 0 && isBlowSwallowed(world, dst);
  const absorbed = isSwallowed ? outcome.dmg : outcome.absorbed;
  bus.emit('combat.attack_resolved', {
    src,
    dst,
    dmg: outcome.dmg - absorbed,
    crit: outcome.crit,
    miss: outcome.miss,
    killed: outcome.killed && !isSwallowed,
    ...(absorbed > 0 ? { absorbed } : {}),
  });
  if (outcome.miss) {
    markInCombat(ctx, src, dst);
    markInCombat(ctx, dst, src);
  } else if (isSwallowed) {
    swallowDamage(ctx, dst, outcome.dmg, src);
  } else {
    applyDamage(ctx, dst, outcome.dmg, src);
  }
  // P6: the blow itself may have staggered him (a light that broke), so never sooner than what holds him back.
  delaySwing(ctx, src, clock.nowMs + 1000 / stats.atkSpeed);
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
  // R2.1: it runs past or up to somebody with a skill; the attack goes on where the run ends.
  if (isDashing(world, attacker)) return;
  // PV1: the attack rests, and only its own walk with it.
  if (isAttackHeld(ctx, attacker)) {
    if (world.get(attacker, MovePath)?.by === COMBAT_MODULE_ID) stopMoving(ctx, attacker, 'halted');
    return;
  }
  // 2. in reach: halt, face, swing
  const reach = reachOf(stats, ctx);
  if (d <= reach) {
    // M4.18: a step further when the walk would end on ground that hurts.
    if (isWalkingOffGround(ctx, attacker, (p) => distanceXZ(p, targetPosition) <= reach)) return;
    // Any running path ends in reach: the combat approach, and also an own `move_to` path when
    // the attack was started while walking (that path does not cancel the attack).
    if (world.has(attacker, MovePath)) stopMoving(ctx, attacker, 'halted');
    // M4.6 review fix: never swing while steering (defence in depth; the attack start already
    // ended it and a new intent cancels the attack).
    stopSteering(ctx, attacker, 'superseded');
    if (d > 0) {
      const heading = Math.atan2(targetPosition.x - position.x, targetPosition.z - position.z);
      turnTo(world, attacker, heading);
    }
    const timer = world.get(attacker, SwingTimer);
    if (!timer || now >= timer.readyAtMs) swing(ctx, attacker, target, stats);
    return;
  }
  // 3. out of reach: approach (approach.ts). M7: a rooted attacker keeps its attack and retries.
  const step = planApproach(ctx, attacker, target, attack, {
    by: COMBAT_MODULE_ID,
    seq: attack.seq,
    standOffM: Math.max(0, stats.attackRange - rules.approach_margin_m),
  });
  if (step.kind === 'lost') {
    stopAutoAttack(ctx, attacker, 'target_lost', { unreachable: step.unreachable });
  } else if (step.kind === 'planned') {
    // A listener of `movement.started` may have ended the attack meanwhile.
    const current = world.get(attacker, AutoAttack);
    if (!current) return;
    world.add(attacker, AutoAttack, { ...current, repathAtMs: step.repathAtMs, goal: step.goal });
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
