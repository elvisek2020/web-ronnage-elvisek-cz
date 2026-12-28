/** How a companion walks: behind his friend, to a drop, out of an arena. Every way is a search of its own, seldom and short: all of them share the budget of the zone. */
import type { EntityId, SimContext } from '../../core';
import {
  hasLineOfSight,
  isMoving,
  MovePath,
  MOVEMENT_ERRORS,
  MoveSpeed,
  planMove,
  setSpeedFactor,
  speedFactorOf,
  steerVelocityOf,
  stopMoving,
  straightReach,
  truncatePath,
  turnTo,
} from '../movement';
import { SPEED_FACTOR_LIMITS } from '@ronnage/shared';
import { Private } from '../presence';
import { InZone, Position, type NavGrid, type Point2 } from '../spatial';
import { freshSearch, type CompanionsState, type Walk } from './state';
import { COMPANIONS_MODULE_ID } from './types';

/** A search at most so often (ms) … */
export const SEARCH_EVERY_MS = 500;
/** … only for a goal that moved by more than this (m) … */
const GOAL_MOVED_M = 2;
/** … never for a longer way (m), and so many refused in a row mean that there is none. */
const LONGEST_WAY_M = 60;
const REFUSED_IN_A_ROW = 3;
/** He looks so far ahead of a friend who walks (s): a little longer than to the next search, or he would run out of way. */
const LOOK_AHEAD_S = 0.8;
/** A new pace has to differ by so much. */
const PACE_STEP = 0.05;

export const metresBetween = (a: Point2, b: Point2): number => Math.hypot(a.x - b.x, a.z - b.z);

/** Where his friend is a moment later. */
function aheadOf(ctx: SimContext, grid: NavGrid, friend: EntityId, at: Position): Point2 {
  const { world } = ctx;
  const path = world.get(friend, MovePath);
  if (path) {
    const line = [{ x: at.x, z: at.z }, ...path.waypoints];
    return truncatePath(line, path.speed * LOOK_AHEAD_S).at(-1) ?? at;
  }
  const steered = steerVelocityOf(world, friend);
  if (!steered) return at;
  const { vx, vz } = steered;
  return straightReach(grid, at, { x: at.x + vx * LOOK_AHEAD_S, z: at.z + vz * LOOK_AHEAD_S });
}

/** `there` = a way leads there or he is there; `closed` = nothing open to him near it; `refused` = no way, `lost` = none again and again. */
export type WalkResult = 'there' | 'closed' | 'refused' | 'lost';

/** Goes to `goal`, if it is time for a search and the goal is another one. */
export function goTo(
  ctx: SimContext,
  walk: Walk,
  entity: EntityId,
  grid: NavGrid,
  goal: Point2,
): WalkResult {
  const { clock } = ctx;
  const { search } = walk;
  if (search.goal && metresBetween(search.goal, goal) <= GOAL_MOVED_M) return 'there';
  if (clock.nowMs < search.nextAtMs) return 'there';
  search.nextAtMs = clock.nowMs + SEARCH_EVERY_MS;
  const result = planMove(ctx, entity, goal, {
    by: COMPANIONS_MODULE_ID,
    grid,
    maxPathLengthM: LONGEST_WAY_M,
  });
  if (result.ok) {
    walk.search = { ...search, goal, refused: 0 };
    return 'there';
  }
  if (result.reason === MOVEMENT_ERRORS.blocked) return 'closed';
  walk.search = { ...search, goal: null, refused: search.refused + 1 };
  return walk.search.refused >= REFUSED_IN_A_ROW ? 'lost' : 'refused';
}

export function halt(ctx: SimContext, walk: Walk, entity: EntityId): void {
  stopMoving(ctx, entity);
  walk.search = { ...freshSearch(), nextAtMs: walk.search.nextAtMs };
}

/** The pace of his friend; slower when he is close behind, faster the more he has to catch up. Left behind he runs, whatever his friend does. */
function keepPace(
  ctx: SimContext,
  { rules }: CompanionsState,
  entity: EntityId,
  friend: EntityId,
  metres: number,
): void {
  const { near_m, far_m, catch_up } = rules.follow;
  const own = speedFactorOf(ctx.world, friend);
  const runs = metres > far_m ? (ctx.content.balance.movement.run_factor ?? 1) : 1;
  const late = Math.min(1, Math.max(0, (metres - near_m) / (far_m - near_m)));
  const share = metres < near_m ? metres / near_m : 1 + (catch_up - 1) * late;
  const { min, max } = SPEED_FACTOR_LIMITS;
  const factor = Math.min(max, Math.max(min, Math.max(own, runs) * share));
  if (Math.abs(factor - speedFactorOf(ctx.world, entity)) < PACE_STEP) return;
  setSpeedFactor(ctx, entity, factor, COMPANIONS_MODULE_ID);
}

/** To something else than his friend: at the pace his friend would go, a little faster. */
export function hurry(
  ctx: SimContext,
  state: CompanionsState,
  entity: EntityId,
  friend: EntityId,
): void {
  keepPace(ctx, state, entity, friend, state.rules.follow.far_m);
}

/** He appears at most so far behind his friend (m), and runs the rest; so near to his home he comes from there. */
export const APPEARS_WITHIN_M = 20;

/** He has a place from now on, and runs to his friend. */
export function turnUp(
  ctx: SimContext,
  state: CompanionsState,
  walk: Walk,
  zoneId: string,
  at: Point2 & { readonly heading: number },
): void {
  const { world, content } = ctx;
  const entity = world.createEntity();
  world.add(entity, Private, { characterIds: [walk.characterId] });
  world.add(entity, Position, { x: at.x, z: at.z, heading: at.heading });
  world.add(entity, InZone, { zoneId });
  const mps = world.get(walk.friend, MoveSpeed)?.mps ?? content.balance.movement.player_speed_mps;
  world.add(entity, MoveSpeed, { mps });
  walk.entity = entity;
  walk.search = freshSearch();
  hurry(ctx, state, entity, walk.friend);
}

/** One tick behind his friend. */
export function follow(
  ctx: SimContext,
  state: CompanionsState,
  walk: Walk,
  entity: EntityId,
  grid: NavGrid,
): WalkResult {
  const { world } = ctx;
  const { near_m, far_m } = state.rules.follow;
  const own = world.require(entity, Position);
  const friendAt = world.require(walk.friend, Position);
  const ahead = aheadOf(ctx, grid, walk.friend, friendAt);
  const aheadM = metresBetween(own, ahead);
  const walks = world.has(entity, MovePath);
  // Beside a wall three metres are not near.
  const sees = hasLineOfSight(grid, own, friendAt);
  if (sees && aheadM <= (walks ? near_m : far_m)) {
    if (!walks) return 'there';
    halt(ctx, walk, entity);
    if (!isMoving(world, walk.friend)) {
      turnTo(world, entity, Math.atan2(friendAt.x - own.x, friendAt.z - own.z));
    }
    return 'there';
  }
  keepPace(ctx, state, entity, walk.friend, metresBetween(own, friendAt));
  return goTo(ctx, walk, entity, grid, ahead);
}
