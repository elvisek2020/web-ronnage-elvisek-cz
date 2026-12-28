import type { Mob as MobTemplate } from '@ronnage/content-schema';
import { profiled, type EntityId, type SimContext, type SystemDef } from '../../core';
import { autoAttackTargetOf, startAutoAttack, stopAutoAttack } from '../combat';
import { isStaggered } from '../effects';
import { isQuieted } from '../lamps';
import { avoidsGroundAt, isDashing, isMoving, planMove } from '../movement';
import { InZone, Position } from '../spatial';
import { cancelCast, castingOf, isSkillReady, useSkill } from '../skills';
import { mobTemplateOf } from '../spawn';
import { healFull, Health, isAlive } from '../vitals';
import { Brain, Dormant, March, SkillRest } from './components';
import {
  AI_MOVE_BY,
  AI_THINK_SECTION,
  HOME_REACHED_M,
  MARCH_ARRIVED_M,
  WANDER_PATH_RADII,
} from './constants';
import {
  chaseLimitM,
  distance,
  engage,
  haltWander,
  nextAttackers,
  planHome,
  resetsOnLeash,
  shouldEvade,
  shouldScare,
  startEvade,
  startScare,
  withoutAttacker,
  writeBrain,
} from './helpers';
import {
  awakeAround,
  type Candidate,
  type IsAwakeAt,
  nearestEnemy,
  playerCandidates,
} from './players';

const TWO_PI = 2 * Math.PI;

function nextWanderAt(ctx: SimContext, now: number): number {
  const { min, max } = ctx.content.balance.ai.wander_pause_s;
  return now + ctx.rng.float(min, max) * 1000;
}

/** Starts a stroll to a random point within `wander_radius_m` (R2.2: its own `ai.wander_m`) of home (failures ignored). */
function wander(ctx: SimContext, mob: EntityId, brain: Brain, template: MobTemplate): void {
  const rules = ctx.content.balance.ai;
  const radius = template.ai.wander_m ?? rules.wander_radius_m;
  if (radius <= 0) return;
  const r = radius * Math.sqrt(ctx.rng.next());
  const a = ctx.rng.float(0, TWO_PI);
  const goal = { x: brain.homeX + r * Math.sin(a), z: brain.homeZ + r * Math.cos(a) };
  // M4.18: nobody strolls onto ground it would rather go round; the draws above happened either way.
  if (avoidsGroundAt(ctx, mob, goal.x, goal.z)) return;
  planMove(ctx, mob, goal, {
    by: AI_MOVE_BY,
    speed: template.stats.move_speed * rules.wander_speed_factor,
    maxPathLengthM: WANDER_PATH_RADII * radius,
  });
}

/**
 * M7 (M7.md §6.3 d): an engaged mob with template `skills` and a living enemy draws exactly one
 * `rng.next()`; below `balance.skills.mob_use_chance` it tries its skills in template order and
 * uses the first ready one that `useSkill` accepts (out of range, cooldown etc. fall through). R2.2: none while
 * `ai.skill_gap_s` runs since its last one; the draw happens all the same. P3: a skill its lamps quiet falls through too.
 */
function useMobSkill(
  ctx: SimContext,
  mob: EntityId,
  template: MobTemplate,
  enemy: EntityId | null,
): void {
  if (template.skills.length === 0 || enemy === null || !isAlive(ctx.world, enemy)) return;
  if (ctx.rng.next() >= ctx.content.balance.skills.mob_use_chance) return;
  const now = ctx.clock.nowMs;
  if (now < (ctx.world.get(mob, SkillRest)?.untilMs ?? 0)) return;
  for (const skillId of template.skills) {
    if (isQuieted(ctx, mob, skillId) || !isSkillReady(ctx.world, mob, skillId, now)) continue;
    if (useSkill(ctx, mob, skillId, { targetId: enemy }).ok) return;
  }
}

/**
 * M5.1 (docs/milestones/M5.1.md §6.3): an idle marching mob. Its home follows it (so leash and the
 * way home after a fight start where the fight started, not at the spawn circle); while it does not
 * walk it plans a path to the goal (`by: 'ai'`, template speed, default path limit; a refusal is
 * retried at the next think). Within `MARCH_ARRIVED_M` the march ends: home = goal, the next idle
 * thinks wander around it as usual.
 */
function marchOn(
  ctx: SimContext,
  mob: EntityId,
  next: Brain,
  march: March,
  pos: { x: number; z: number },
): Brain {
  const { world } = ctx;
  if (distance(pos.x, pos.z, march.x, march.z) <= MARCH_ARRIVED_M) {
    world.remove(mob, March);
    return { ...next, homeX: march.x, homeZ: march.z };
  }
  if (!isMoving(world, mob)) planMove(ctx, mob, { x: march.x, z: march.z }, { by: AI_MOVE_BY });
  return { ...next, homeX: pos.x, homeZ: pos.z };
}

/**
 * M4.13 (ADR 0046): does an engaged mob give up the fight because of the distance from its home? A
 * strong mob right beyond `leash_range`; an ordinary one keeps chasing while an enemy hit it within
 * `chase.provoked_s`, up to `leash_range × chase.max_leash_factor`.
 */
function leashed(ctx: SimContext, brain: Brain, template: MobTemplate, fromHome: number): boolean {
  if (fromHome <= template.ai.leash_range) return false;
  if (resetsOnLeash(template)) return true;
  if (fromHome > chaseLimitM(ctx, template)) return true;
  const provokedMs = ctx.content.balance.ai.chase.provoked_s * 1000;
  return ctx.clock.nowMs - brain.provokedAtMs >= provokedMs;
}

/** One decision of one mob (M3.md §5.6, M4.13.md §2.3); returns the new Brain. */
function decide(
  ctx: SimContext,
  mob: EntityId,
  brain: Brain,
  template: MobTemplate,
  candidates: () => Candidate[],
): Brain {
  const { world, clock } = ctx;
  const now = clock.nowMs;
  const pos = world.require(mob, Position);
  const home = { x: brain.homeX, z: brain.homeZ };
  const fromHome = distance(home.x, home.z, pos.x, pos.z);
  const next: Brain = { ...brain, nextThinkMs: now + ctx.content.balance.ai.think_interval_ms };
  const goHome = (): Brain => {
    planHome(ctx, mob, home, template);
    return { ...next, state: 'returning', enemy: null, fleeUntilMs: 0 };
  };
  /** A strong mob that gives up on an enemy who is still there: deaf until home, or it could be shot from where it cannot get. */
  const giveUp = (): Brain => ({ ...goHome(), evading: resetsOnLeash(template) });

  switch (brain.state) {
    case 'engaged': {
      const casting = castingOf(world, mob);
      if (leashed(ctx, brain, template, fromHome)) {
        // M4.13: only strong mobs heal at once (and those that evade a much weaker enemy they never
        // got at); any other mob walks home wounded.
        const against = casting ? brain.enemy : autoAttackTargetOf(world, mob);
        const evade = shouldEvade(ctx, brain, template, against);
        cancelCast(ctx, mob, 'moved');
        stopAutoAttack(ctx, mob, 'leash');
        if (evade) return startEvade(ctx, mob, next, template);
        if (resetsOnLeash(template)) healFull(ctx, mob);
        return giveUp();
      }
      // R2.1: a cast has stopped the auto-attack, that is no lost enemy. It goes on by itself afterwards.
      if (casting || isStaggered(world, mob) || isDashing(world, mob)) return next;
      const enemy = autoAttackTargetOf(world, mob);
      if (enemy === null) {
        // M6.4: one of a group fell, the fight goes on with the others.
        for (const other of nextAttackers(ctx, brain)) {
          if (!startAutoAttack(ctx, mob, other).ok) continue;
          return { ...next, enemy: other, others: withoutAttacker(brain.others, other) };
        }
        // Its enemy fell and nobody else is there: whoever strikes it on the way home has a fight.
        return brain.enemy !== null && isAlive(world, brain.enemy) ? giveUp() : goHome();
      }
      // M7: a scare at low HP, else maybe use a skill on the enemy.
      if (shouldScare(ctx, mob, brain, template)) {
        return startScare(ctx, mob, next, template, enemy);
      }
      useMobSkill(ctx, mob, template, enemy);
      return next;
    }
    case 'fleeing': {
      // The scare ends when the mob stops walking or its time is up; M4.13: it then turns back.
      if (isMoving(world, mob) && now < brain.fleeUntilMs) return next;
      if (brain.enemy !== null && engage(ctx, mob, brain.enemy, ['fleeing'])) {
        return { ...next, state: 'engaged', fleeUntilMs: 0 };
      }
      return goHome();
    }
    case 'returning': {
      if (isMoving(world, mob)) return next;
      if (fromHome <= HOME_REACHED_M) {
        // M4.13: an ordinary mob is home with the HP it has, only `vitals.regen` heals it.
        if (resetsOnLeash(template) || brain.evading) healFull(ctx, mob);
        return {
          ...next,
          state: 'idle',
          evading: false,
          nextWanderMs: nextWanderAt(ctx, now),
        };
      }
      return goHome();
    }
    case 'idle': {
      if (template.ai.type === 'aggressive' && template.ai.aggro_range > 0) {
        const zoneId = world.get(mob, InZone)?.zoneId;
        const enemy =
          zoneId === undefined
            ? null
            : nearestEnemy(world, mob, candidates(), zoneId, pos.x, pos.z, template.ai.aggro_range);
        if (enemy !== null && startAutoAttack(ctx, mob, enemy).ok) {
          haltWander(ctx, mob);
          const health = world.require(mob, Health);
          const struckAtMs = health.hp >= health.maxHp ? now : brain.struckAtMs;
          return { ...next, state: 'engaged', enemy, struckAtMs };
        }
      }
      // M5.1: a marching mob walks to its goal instead of wandering (march draws no rng).
      const march = world.get(mob, March);
      if (march) return marchOn(ctx, mob, next, march, pos);
      if (now >= brain.nextWanderMs && !isMoving(world, mob)) {
        wander(ctx, mob, brain, template);
        return { ...next, nextWanderMs: nextWanderAt(ctx, now) };
      }
      return next;
    }
  }
}

function think(ctx: SimContext): void {
  const { world, clock, content } = ctx;
  const now = clock.nowMs;
  let cached: Candidate[] | null = null;
  const candidates = (): Candidate[] => (cached ??= playerCandidates(world));
  // M6.2: mob dormancy (absent config = every due mob decides, exactly as before).
  const dormancy = content.balance.ai.dormancy;
  const cellSize = content.balance.aoi.cell_size_m;
  const radiusCells = dormancy ? Math.ceil(dormancy.radius_m / cellSize) : 0;
  let isAwakeAt: IsAwakeAt | null = null;

  for (const mob of world.query(Brain, Position)) {
    const brain = world.get(mob, Brain);
    if (!brain || now < brain.nextThinkMs || !isAlive(world, mob)) continue;
    const template = mobTemplateOf(world, content, mob);
    if (!template) continue;
    if (
      dormancy &&
      brain.state === 'idle' &&
      !world.has(mob, March) &&
      !isMoving(world, mob) &&
      autoAttackTargetOf(world, mob) === null
    ) {
      const pos = world.require(mob, Position);
      const zoneId = world.get(mob, InZone)?.zoneId;
      isAwakeAt ??= awakeAround(content, candidates(), cellSize, radiusCells);
      if (zoneId === undefined || !isAwakeAt(zoneId, pos.x, pos.z)) {
        // Skip the decision: no rng draw, no path, no aggro scan.
        world.add(mob, Brain, { ...brain, nextThinkMs: now + dormancy.think_interval_ms });
        if (!world.has(mob, Dormant)) world.add(mob, Dormant, { sinceMs: now });
        continue;
      }
    }
    writeBrain(ctx, mob, decide(ctx, mob, brain, template, candidates));
  }
}

/**
 * `ai.think` (pre_update, order 10 = after `spawn.respawn`): the whole run goes through
 * `profiled(ctx, AI_THINK_SECTION, ...)`; each alive mob whose `nextThinkMs` passed decides:
 * leash / return home / aggro scan / wander (M3.md §5.6); M7: the scare and mob skills while engaged,
 * M4.13: the end of a scare (back to the enemy), wounded ordinary mobs vs. strong mobs; M5.1: an idle marching mob walks to its march goal instead of wandering.
 * M6.2 (`balance.ai.dormancy`): an idle, standing, non-marching mob without an auto-attack target
 * and with no living player in the AOI cells within `ceil(radius_m / cell_size_m)` (Chebyshev)
 * skips its decision (no rng draw), is marked `Dormant` and thinks again after the dormancy
 * `think_interval_ms`; the next decision (or an engagement by a hit, taunt, pack call or debuff)
 * wakes it.
 */
export const thinkSystem: SystemDef = {
  id: 'ai.think',
  phase: 'pre_update',
  order: 10,
  run(ctx) {
    profiled(ctx, AI_THINK_SECTION, () => think(ctx));
  },
};
