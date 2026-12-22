import type { Mob as MobTemplate } from '@ronnage/content-schema';
import type { EntityId, SimContext } from '../../core';
import { startAutoAttack, stopAutoAttack } from '../combat';
import { MovePath, planMove, stopMoving } from '../movement';
import { Position } from '../spatial';
import { Health, isAlive } from '../vitals';
import { Brain, Dormant } from './components';
import { AI_MOVE_BY, FLEE_EXTRA_S, FLEE_PATH_FACTOR, HOME_PATH_EXTRA_M } from './constants';

/**
 * M6.2 (§7.2): stores the mob's new Brain and wakes it: a `Dormant` mark is removed and its next
 * think comes no later than one regular `think_interval_ms` from now (an engaged mob must not wait
 * out the long dormant interval). Every Brain write of `ai` after the spawn goes through here.
 */
export function writeBrain(ctx: SimContext, mob: EntityId, brain: Brain): void {
  const { world } = ctx;
  if (world.has(mob, Dormant)) {
    world.remove(mob, Dormant);
    const latest = ctx.clock.nowMs + ctx.content.balance.ai.think_interval_ms;
    world.add(mob, Brain, { ...brain, nextThinkMs: Math.min(brain.nextThinkMs, latest) });
    return;
  }
  world.add(mob, Brain, brain);
}

/** Stops a stroll / way home planned by `ai` (when the mob starts fighting). */
export function haltWander(ctx: SimContext, mob: EntityId): void {
  if (ctx.world.get(mob, MovePath)?.by === AI_MOVE_BY) stopMoving(ctx, mob, 'halted');
}

/** Plans the way home (failures are retried by the next think; never a teleport). */
export function planHome(
  ctx: SimContext,
  mob: EntityId,
  home: { x: number; z: number },
  leashRange: number,
): boolean {
  return planMove(ctx, mob, home, {
    by: AI_MOVE_BY,
    maxPathLengthM: 2 * leashRange + HOME_PATH_EXTRA_M,
  }).ok;
}

/** Euclidean XZ distance. */
export function distance(ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  return Math.sqrt(dx * dx + dz * dz);
}

/**
 * M7: makes a living mob with a Brain fight `enemy` (taunt, pack call, a debuff): `startAutoAttack`
 * ok → the stroll stops and the Brain becomes `engaged` with that enemy. A fleeing mob ignores it.
 * `onlyIdle` restricts it to idle mobs (pack call, debuffs). Returns whether it engaged.
 */
export function engage(
  ctx: SimContext,
  mob: EntityId,
  enemy: EntityId,
  onlyIdle: boolean,
): boolean {
  const { world } = ctx;
  const brain = world.exists(mob) ? world.get(mob, Brain) : undefined;
  if (!brain || brain.state === 'fleeing' || (onlyIdle && brain.state !== 'idle')) return false;
  if (!isAlive(world, mob) || !isAlive(world, enemy)) return false;
  if (!startAutoAttack(ctx, mob, enemy).ok) return false;
  haltWander(ctx, mob);
  writeBrain(ctx, mob, { ...world.require(mob, Brain), state: 'engaged', enemy });
  return true;
}

/** M7: true when the mob has `ai.flee` and its HP fraction is at or below `hp_pct`. */
export function shouldFlee(ctx: SimContext, mob: EntityId, template: MobTemplate): boolean {
  const flee = template.ai.flee;
  if (!flee || !isAlive(ctx.world, mob)) return false;
  const health = ctx.world.get(mob, Health);
  return health !== undefined && health.maxHp > 0 && health.hp / health.maxHp <= flee.hp_pct;
}

/**
 * M7 (M7.md §6.3 e): the mob stops fighting and runs `distance_m` straight away from `from` (its
 * enemy) at `move_speed × speed_factor` (fixed speed, by `ai`); when no such path can be planned it
 * walks home instead. Returns the new Brain (`fleeing` until it stops walking or `fleeUntilMs`).
 */
export function startFlee(
  ctx: SimContext,
  mob: EntityId,
  brain: Brain,
  template: MobTemplate,
  from: { x: number; z: number } | null,
): Brain {
  const flee = template.ai.flee;
  const now = ctx.clock.nowMs;
  if (!flee) return brain;
  stopAutoAttack(ctx, mob, 'command');
  const pos = ctx.world.require(mob, Position);
  let dx = from ? pos.x - from.x : 0;
  let dz = from ? pos.z - from.z : 0;
  let len = Math.sqrt(dx * dx + dz * dz);
  if (len === 0) {
    // On top of the enemy (or no enemy): run along the own heading.
    dx = Math.sin(pos.heading);
    dz = Math.cos(pos.heading);
    len = 1;
  }
  const goal = { x: pos.x + (dx / len) * flee.distance_m, z: pos.z + (dz / len) * flee.distance_m };
  const speed = template.stats.move_speed * flee.speed_factor;
  const fled = planMove(ctx, mob, goal, {
    by: AI_MOVE_BY,
    speed,
    maxPathLengthM: FLEE_PATH_FACTOR * flee.distance_m,
  }).ok;
  if (!fled) planHome(ctx, mob, { x: brain.homeX, z: brain.homeZ }, template.ai.leash_range);
  return {
    ...brain,
    state: 'fleeing',
    enemy: null,
    fleeUntilMs: now + (flee.distance_m / speed + FLEE_EXTRA_S) * 1000,
  };
}
