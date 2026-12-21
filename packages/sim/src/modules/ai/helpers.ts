import type { EntityId, SimContext } from '../../core';
import { MovePath, planMove, stopMoving } from '../movement';
import { AI_MOVE_BY, HOME_PATH_EXTRA_M } from './constants';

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
