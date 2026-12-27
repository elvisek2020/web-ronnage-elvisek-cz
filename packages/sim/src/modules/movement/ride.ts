import { isAlongFlow } from '@ronnage/shared';
import type { CommandResult, EntityId, SimContext } from '../../core';
import type { Point2 } from '../spatial';
import { resolveMover, startPath } from './api';
import { Immobile, MoveHold, MovePath, Steer } from './components';
import { hasLineOfSight } from './pathfinding';
import { MOVEMENT_ERRORS } from './types';

export interface RideOptions {
  speedMps: number;
  /** Module that carries it (`MovePath.by`). */
  by: string;
}

/**
 * P1 (ADR 0095, docs/modules/tide.md): `entity` is carried along `line` at a fixed speed. An ordinary path for everybody who watches, never searched: it
 * ends before the first piece something solid stands on. It ends steering, and whatever replaces or stops a path ends it too; only a stick that points
 * along it does not (`holdsAlongRide`). `MovePath.seq` = the last intent heard of the entity. Refused without a change: `immobile`, `held`, `blocked`.
 */
export function ride(
  ctx: SimContext,
  entity: EntityId,
  line: readonly Point2[],
  { speedMps, by }: RideOptions,
): CommandResult {
  const { world } = ctx;
  const mover = resolveMover(entity, ctx);
  if (!mover) return { ok: false, reason: MOVEMENT_ERRORS.invalid_actor };
  if (world.has(entity, Immobile)) return { ok: false, reason: MOVEMENT_ERRORS.immobile };
  if (world.has(entity, MoveHold)) return { ok: false, reason: MOVEMENT_ERRORS.held };
  const { x, z } = mover.position;
  const points: Point2[] = [{ x, z }];
  for (const point of line) {
    if (!hasLineOfSight(mover.grid, points.at(-1) as Point2, point)) break;
    points.push({ x: point.x, z: point.z });
  }
  if (points.length < 2) return { ok: false, reason: MOVEMENT_ERRORS.blocked };
  const seq = Math.max(world.get(entity, Steer)?.seq ?? 0, world.get(entity, MovePath)?.seq ?? 0);
  const path: MovePath = { waypoints: [], speed: speedMps, seq, by, fixedSpeed: true, ride: true };
  startPath(ctx, entity, path, points, 0, false);
  return { ok: true };
}

/** Nearer than this a waypoint gives no direction (m). */
const DIRECTION_FROM_M = 0.01;

/**
 * @internal A current carries the entity and a stick pushed to `angle` points along it (`balance.tide.along_deg`): a thumb that trembles or a camera that
 * turns is no step of its own. The direction of the current is the one to the next waypoint, the piece of the line the client draws the figure on.
 */
export function holdsAlongRide(
  { content }: Pick<SimContext, 'content'>,
  path: MovePath | undefined,
  from: Point2,
  angle: number,
): boolean {
  const alongDeg = content.balance.tide?.along_deg;
  if (path?.ride !== true || alongDeg === undefined) return false;
  const next = path.waypoints.find(
    ({ x, z }) => Math.hypot(x - from.x, z - from.z) > DIRECTION_FROM_M,
  );
  return (
    next !== undefined && isAlongFlow(angle, Math.atan2(next.x - from.x, next.z - from.z), alongDeg)
  );
}
