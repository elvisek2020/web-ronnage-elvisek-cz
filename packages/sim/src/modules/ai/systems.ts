import type { Mob as MobTemplate } from '@ronnage/content-schema';
import { profiled, type EntityId, type SimContext, type SystemDef } from '../../core';
import { autoAttackTargetOf, startAutoAttack, stopAutoAttack } from '../combat';
import { isMoving, planMove } from '../movement';
import { InZone, Position } from '../spatial';
import { mobTemplateOf } from '../spawn';
import { Faction, healFull, isAlive } from '../vitals';
import { Brain } from './components';
import { AI_MOVE_BY, AI_THINK_SECTION, HOME_REACHED_M, WANDER_PATH_RADII } from './constants';
import { distance, haltWander, planHome } from './helpers';

const TWO_PI = 2 * Math.PI;

interface Candidate {
  entity: EntityId;
  x: number;
  z: number;
  zoneId: string;
}

/** Alive player-faction entities with a position, ascending by id (computed once per run). */
function playerCandidates(ctx: SimContext): Candidate[] {
  const { world } = ctx;
  const result: Candidate[] = [];
  for (const entity of world.query(Faction, Position, InZone)) {
    if (world.get(entity, Faction)?.id !== 'player' || !isAlive(world, entity)) continue;
    const pos = world.require(entity, Position);
    result.push({ entity, x: pos.x, z: pos.z, zoneId: world.require(entity, InZone).zoneId });
  }
  return result;
}

/** Nearest candidate in the zone within `range` (ties: lower id), or null. */
function nearestEnemy(
  candidates: readonly Candidate[],
  zoneId: string,
  x: number,
  z: number,
  range: number,
): EntityId | null {
  let best: EntityId | null = null;
  let bestD = Number.POSITIVE_INFINITY;
  for (const c of candidates) {
    if (c.zoneId !== zoneId) continue;
    const d = distance(x, z, c.x, c.z);
    if (d <= range && d < bestD) {
      best = c.entity;
      bestD = d;
    }
  }
  return best;
}

function nextWanderAt(ctx: SimContext, now: number): number {
  const { min, max } = ctx.content.balance.ai.wander_pause_s;
  return now + ctx.rng.float(min, max) * 1000;
}

/** Starts a stroll to a random point within `wander_radius_m` of home (failures ignored). */
function wander(ctx: SimContext, mob: EntityId, brain: Brain, template: MobTemplate): void {
  const rules = ctx.content.balance.ai;
  const radius = rules.wander_radius_m;
  if (radius <= 0) return;
  const r = radius * Math.sqrt(ctx.rng.next());
  const a = ctx.rng.float(0, TWO_PI);
  planMove(
    ctx,
    mob,
    { x: brain.homeX + r * Math.sin(a), z: brain.homeZ + r * Math.cos(a) },
    {
      by: AI_MOVE_BY,
      speed: template.stats.move_speed * rules.wander_speed_factor,
      maxPathLengthM: WANDER_PATH_RADII * radius,
    },
  );
}

/** One decision of one mob (M3.md §5.6); returns the new Brain. */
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

  switch (brain.state) {
    case 'engaged': {
      if (fromHome > template.ai.leash_range) {
        stopAutoAttack(ctx, mob, 'leash');
        healFull(ctx, mob);
        planHome(ctx, mob, home, template.ai.leash_range);
        return { ...next, state: 'returning', enemy: null };
      }
      if (autoAttackTargetOf(world, mob) === null) {
        planHome(ctx, mob, home, template.ai.leash_range);
        return { ...next, state: 'returning', enemy: null };
      }
      return next;
    }
    case 'returning': {
      if (isMoving(world, mob)) return next;
      if (fromHome <= HOME_REACHED_M) {
        healFull(ctx, mob);
        return { ...next, state: 'idle', nextWanderMs: nextWanderAt(ctx, now) };
      }
      planHome(ctx, mob, home, template.ai.leash_range);
      return next;
    }
    case 'idle': {
      if (template.ai.type === 'aggressive' && template.ai.aggro_range > 0) {
        const zoneId = world.get(mob, InZone)?.zoneId;
        const enemy =
          zoneId === undefined
            ? null
            : nearestEnemy(candidates(), zoneId, pos.x, pos.z, template.ai.aggro_range);
        if (enemy !== null && startAutoAttack(ctx, mob, enemy).ok) {
          haltWander(ctx, mob);
          return { ...next, state: 'engaged', enemy };
        }
      }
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
  const candidates = (): Candidate[] => (cached ??= playerCandidates(ctx));

  for (const mob of world.query(Brain, Position)) {
    const brain = world.get(mob, Brain);
    if (!brain || now < brain.nextThinkMs || !isAlive(world, mob)) continue;
    const template = mobTemplateOf(world, content, mob);
    if (!template) continue;
    world.add(mob, Brain, decide(ctx, mob, brain, template, candidates));
  }
}

/**
 * `ai.think` (pre_update, order 10 = after `spawn.respawn`): the whole run goes through
 * `profiled(ctx, AI_THINK_SECTION, ...)`; each alive mob whose `nextThinkMs` passed decides:
 * leash / return home / aggro scan / wander (M3.md §5.6).
 */
export const thinkSystem: SystemDef = {
  id: 'ai.think',
  phase: 'pre_update',
  order: 10,
  run(ctx) {
    profiled(ctx, AI_THINK_SECTION, () => think(ctx));
  },
};
