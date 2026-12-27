import type { CommandResult, EntityId, SimContext, World } from '../../core';
import { resolveMover, startPath } from './api';
import { Immobile, MoveHold, MovePath, Planted } from './components';
import { straightReach } from './pathfinding';
import { MOVEMENT_ERRORS } from './types';

export interface DashOptions {
  speedMps: number;
  /** Module whose skill it is (`MovePath.by`). */
  by: string;
  seq?: number;
}

/** A way shorter than this is none (m). */
const LEAST_WAY_M = 0.1;

/**
 * R2.1 (docs/milestones/R2.md §3): `entity` runs in one straight line towards `to` at a fixed speed and ends before the first
 * closed cell. An ordinary path for everybody who watches; it ends steering, and any own movement ends it. Refused without
 * a change: `immobile`, `held`, and `blocked` when a wall stands right in front.
 */
export function dash(
  ctx: SimContext,
  entity: EntityId,
  to: { x: number; z: number },
  { speedMps, by, seq = 0 }: DashOptions,
): CommandResult {
  const { world } = ctx;
  const mover = resolveMover(entity, ctx);
  if (!mover) return { ok: false, reason: MOVEMENT_ERRORS.invalid_actor };
  if (world.has(entity, Immobile) || world.has(entity, Planted)) {
    return { ok: false, reason: MOVEMENT_ERRORS.immobile };
  }
  if (world.has(entity, MoveHold)) return { ok: false, reason: MOVEMENT_ERRORS.held };
  const { x, z } = mover.position;
  const end = straightReach(mover.grid, { x, z }, to);
  if (Math.hypot(end.x - x, end.z - z) < LEAST_WAY_M) {
    return { ok: false, reason: MOVEMENT_ERRORS.blocked };
  }
  const path: MovePath = { waypoints: [], speed: speedMps, seq, by, fixedSpeed: true, dash: true };
  startPath(ctx, entity, path, [{ x, z }, end], 0, false);
  return { ok: true };
}

/** True while the entity runs a `dash`. */
export function isDashing(world: World, entity: EntityId): boolean {
  return world.exists(entity) && world.get(entity, MovePath)?.dash === true;
}
