import type { Mob as MobTemplate } from '@ronnage/content-schema';
import type { EntityId, SimContext } from '../../core';
import { startAutoAttack, stopAutoAttack } from '../combat';
import { isMoving, MovePath, planMove, speedFactorOf, stopMoving } from '../movement';
import { bodyLevelOf, Level } from '../progression';
import { Position } from '../spatial';
import { isStrongMob, mobTemplateOf } from '../spawn';
import { healFull, Health, isAlive } from '../vitals';
import { Brain, Dormant, type Attacker, type BrainState } from './components';
import {
  AI_MOVE_BY,
  FLEE_EXTRA_S,
  FLEE_PATH_FACTOR,
  HOME_PATH_EXTRA_M,
  OTHERS_MAX,
} from './constants';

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

/**
 * M4.13 (ADR 0046): the one anti-abuse rule. A strong mob (`rank: rare` or `ai.leash_reset`) gives a
 * fight up right beyond `leash_range`, heals to full and ignores hits, taunts and debuffs until it is
 * home (`evading`). One that goes home because its enemy fell is still wounded, so it hears them. Every other mob is ordinary: it
 * keeps its wounds and can always be fought again.
 */
export function resetsOnLeash(template: MobTemplate): boolean {
  return isStrongMob(template);
}

/** M4.13: how far from home (m) an ordinary mob follows a live fight. */
export function chaseLimitM(ctx: SimContext, template: MobTemplate): number {
  return template.ai.leash_range * ctx.content.balance.ai.chase.max_leash_factor;
}

/**
 * M4.13 (ADR 0046): must an ordinary mob that gives a fight up heal like a strong one? Only when a
 * much weaker player (`chase.evade_level_gap` or more levels below it) wears it down from where it
 * cannot strike back: no own swing for `chase.evade_after_s`. Without this a level-4 mage could
 * shoot a level-15 wolf over a cliff without any risk. Fights near the mob's own level never evade
 * (many places around the starting town have a brook or a wall between the mage and the animal).
 */
export function shouldEvade(
  ctx: SimContext,
  brain: Brain,
  template: MobTemplate,
  enemy: EntityId | null,
): boolean {
  if (enemy === null || !ctx.world.exists(enemy) || resetsOnLeash(template)) return false;
  const { evade_after_s, evade_level_gap } = ctx.content.balance.ai.chase;
  // D1: how strong the body is, in step with a weaker friend too.
  if (!ctx.world.has(enemy, Level)) return false;
  if (template.level - bodyLevelOf(ctx.world, enemy) < evade_level_gap) return false;
  return ctx.clock.nowMs - brain.struckAtMs >= evade_after_s * 1000;
}

/** M4.13: heals the mob and sends it home, deaf to hits, taunts and debuffs. Returns its Brain. */
export function startEvade(
  ctx: SimContext,
  mob: EntityId,
  brain: Brain,
  template: MobTemplate,
): Brain {
  healFull(ctx, mob);
  planHome(ctx, mob, { x: brain.homeX, z: brain.homeZ }, template);
  return { ...brain, state: 'returning', enemy: null, fleeUntilMs: 0, evading: true };
}

/** Plans the way home (failures are retried by the next think; never a teleport). */
export function planHome(
  ctx: SimContext,
  mob: EntityId,
  home: { x: number; z: number },
  template: MobTemplate,
): boolean {
  return planMove(ctx, mob, home, {
    by: AI_MOVE_BY,
    maxPathLengthM: 2 * chaseLimitM(ctx, template) + HOME_PATH_EXTRA_M,
  }).ok;
}

/** Euclidean XZ distance. */
export function distance(ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  return Math.sqrt(dx * dx + dz * dz);
}

/**
 * M4.13: whether a hit, taunt or debuff can pull a `returning` mob back into the fight: within `leash_range` of its home, unless
 * it is deaf (`evading`), which a strong mob is after it gave up on a living enemy.
 */
export function canReengage(ctx: SimContext, mob: EntityId, brain: Brain): boolean {
  const template = mobTemplateOf(ctx.world, ctx.content, mob);
  const pos = ctx.world.get(mob, Position);
  if (!template || !pos || brain.evading) return false;
  return distance(brain.homeX, brain.homeZ, pos.x, pos.z) <= template.ai.leash_range;
}

/**
 * M7: makes a living mob with a Brain fight `enemy` (a hit, taunt, pack call, a debuff):
 * `startAutoAttack` ok → the stroll, scare or way home stops and the Brain becomes `engaged` with
 * that enemy. `from` lists the states it may leave; a `returning` mob also needs `canReengage`
 * (M4.13). Returns whether it engaged.
 */
export function engage(
  ctx: SimContext,
  mob: EntityId,
  enemy: EntityId,
  from: readonly BrainState[],
): boolean {
  const { world } = ctx;
  const brain = world.exists(mob) ? world.get(mob, Brain) : undefined;
  if (!brain || !from.includes(brain.state)) return false;
  if (!isAlive(world, mob) || !isAlive(world, enemy)) return false;
  if (brain.state === 'returning' && !canReengage(ctx, mob, brain)) return false;
  if (!startAutoAttack(ctx, mob, enemy).ok) return false;
  haltWander(ctx, mob);
  writeBrain(ctx, mob, {
    ...world.require(mob, Brain),
    state: 'engaged',
    enemy,
    fleeUntilMs: 0,
  });
  return true;
}

/** M6.4: the attackers a mob remembers once `entity` has hit it now, newest first. */
export function withAttacker(
  others: readonly Attacker[],
  entity: EntityId,
  atMs: number,
): readonly Attacker[] {
  return [{ entity, atMs }, ...withoutAttacker(others, entity)].slice(0, OTHERS_MAX);
}

/** M6.4: the attackers a mob remembers without `entity`. */
export function withoutAttacker(
  others: readonly Attacker[],
  entity: EntityId,
): readonly Attacker[] {
  return others.filter((other) => other.entity !== entity);
}

/**
 * M6.4: whom an engaged mob can turn to when its enemy is dead or gone, newest first: the other attackers that are alive and hit
 * it within `chase.provoked_s`. Who died is forgotten at once (`vitals.died` in ./subscriptions); an enemy that is merely out of
 * reach is no reason (the mob goes home as before).
 */
export function nextAttackers(ctx: SimContext, brain: Brain): EntityId[] {
  const { world, clock, content } = ctx;
  if (brain.enemy !== null && isAlive(world, brain.enemy)) return [];
  const since = clock.nowMs - content.balance.ai.chase.provoked_s * 1000;
  return brain.others
    .filter(({ entity, atMs }) => atMs > since && isAlive(world, entity))
    .map(({ entity }) => entity);
}

/**
 * M7: true when the mob has `ai.flee`, its HP fraction is at or below `hp_pct` and (M4.13) it has
 * not been scared in this fight yet.
 */
export function shouldScare(
  ctx: SimContext,
  mob: EntityId,
  brain: Brain,
  template: MobTemplate,
): boolean {
  const flee = template.ai.flee;
  if (!flee || brain.scared || !isAlive(ctx.world, mob)) return false;
  const health = ctx.world.get(mob, Health);
  return health !== undefined && health.maxHp > 0 && health.hp / health.maxHp <= flee.hp_pct;
}

/**
 * M7, M4.13 (ADR 0046): the one scare of a fight. The mob stops fighting and runs `distance_m`
 * straight away from `enemy` at `move_speed × speed_factor ×` its `SpeedFactor` (a slow slows the
 * scare too; fixed speed, by `ai`), keeping `enemy` to turn back to. A cornered mob (no path: wall,
 * root, busy search; or a goal beyond the chase limit) uses its scare up and goes on fighting.
 * Returns the new Brain.
 */
export function startScare(
  ctx: SimContext,
  mob: EntityId,
  brain: Brain,
  template: MobTemplate,
  enemy: EntityId | null,
): Brain {
  const { world, clock } = ctx;
  const flee = template.ai.flee;
  if (!flee) return brain;
  const cornered: Brain = { ...brain, scared: true };
  const pos = world.require(mob, Position);
  const from = enemy !== null && world.exists(enemy) ? world.get(enemy, Position) : undefined;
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
  if (distance(brain.homeX, brain.homeZ, goal.x, goal.z) > chaseLimitM(ctx, template)) {
    return cornered;
  }
  const speed = template.stats.move_speed * flee.speed_factor * speedFactorOf(world, mob);
  const planned = planMove(ctx, mob, goal, {
    by: AI_MOVE_BY,
    speed,
    maxPathLengthM: FLEE_PATH_FACTOR * flee.distance_m,
  }).ok;
  // `ok` without a path = the goal snapped to where it already stands: cornered as well.
  if (!planned || !isMoving(world, mob)) return cornered;
  // The new `ai` path already ended the auto-attack (combat subscription); kept as a safeguard.
  stopAutoAttack(ctx, mob, 'command');
  return {
    ...cornered,
    state: 'fleeing',
    enemy,
    fleeUntilMs: clock.nowMs + (flee.distance_m / speed + FLEE_EXTRA_S) * 1000,
  };
}
