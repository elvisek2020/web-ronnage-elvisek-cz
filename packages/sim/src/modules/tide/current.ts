/** The current of a gully: whom it may take, the four seconds before it does, the ride (docs/modules/tide.md „Svezení“). */
import type { TidePoint } from '@ronnage/content-schema';
import {
  flowHeading,
  nearestGully,
  openGullies,
  type GullySpot,
  type OpenGully,
} from '@ronnage/shared';
import type { EntityId, SimContext, World } from '../../core';
import { AutoAttack } from '../combat';
import { HazardShelter } from '../hazards';
import { LootApproach } from '../loot';
import { Immobile, isDashing, isMoveHeld, MovePath, ride, stopMoving } from '../movement';
import { NpcApproach, NpcSession } from '../npc';
import { isBot } from '../presence';
import { isUsingQuestObject } from '../quests';
import { castingOf, SkillApproach } from '../skills';
import type { Position } from '../spatial';
import { isTravelling } from '../travel';
import { isAlive, isInCombat } from '../vitals';
import { tideCarryOf } from './api';
import { TideRide, TideWait } from './components';
import { floodedAt, type Sea } from './sea';
import { TIDE_MODULE_ID } from './types';

/** Less line than this ahead of a character: no ride, it would be over before it is one. */
const LEAST_RIDE_M = 15;
/** The ride joins the line so far ahead, or the figure would first go straight across to the middle. */
const JOIN_AHEAD_M = 4;
/** Whoever is on his way out by an own click and leaves the gully within this (s) once the ring is full is not taken any more. */
const NEARLY_OUT_S = 2;
/** A way is looked at in pieces of this length (m), half a cell of the layer. */
const LOOK_AHEAD_M = 0.5;
/** The arrow of the ring turns with the gully, but not at every step (radians). */
const TURNED = Math.PI / 9;

const gulliesByZone = new WeakMap<object, readonly OpenGully[]>();

function gulliesOf({ content }: SimContext, zoneId: string): readonly OpenGully[] {
  const gullies = content.zones[zoneId]?.tide?.gullies ?? [];
  let open = gulliesByZone.get(gullies);
  if (!open) gulliesByZone.set(gullies, (open = openGullies(gullies)));
  return open;
}

/** Nobody is carried who does something: every one of these is a will of his own, or somebody else holds him. */
function letsItselfBeCarried(ctx: SimContext, entity: EntityId): boolean {
  const { world } = ctx;
  return (
    !isBot(world, entity) &&
    isAlive(world, entity) &&
    !world.has(entity, Immobile) &&
    !isMoveHeld(world, entity) &&
    !isInCombat(ctx, entity) &&
    !world.has(entity, AutoAttack) &&
    !world.has(entity, SkillApproach) &&
    !world.has(entity, LootApproach) &&
    castingOf(world, entity) === null &&
    !world.has(entity, NpcSession) &&
    !world.has(entity, NpcApproach) &&
    !isTravelling(world, entity) &&
    !isUsingQuestObject(world, entity) &&
    !isDashing(world, entity) &&
    world.get(entity, HazardShelter)?.away !== true
  );
}

/** The rest of the line in the direction of the current, and how long it is from the place beside `from`. */
function lineAhead(
  { gully: { line }, piece }: GullySpot,
  flow: 1 | -1,
  from: Position,
): { points: { x: number; z: number }[]; metres: number } {
  const rest: readonly TidePoint[] =
    flow === 1 ? line.slice(piece + 1) : line.slice(0, piece + 1).reverse();
  const [a, b] = [line[piece] as TidePoint, line[piece + 1] as TidePoint];
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const along = ((from.x - a[0]) * (b[0] - a[0]) + (from.z - a[1]) * (b[1] - a[1])) / length;
  const t = Math.max(0, Math.min(length, along));
  let last: TidePoint = flow === 1 ? b : a;
  // Beside the point on the line; the way sideways to it is no length of the ride.
  let metres = flow === 1 ? length - t : t;
  const points: { x: number; z: number }[] = [];
  for (const point of rest) {
    metres += Math.hypot(point[0] - last[0], point[1] - last[1]);
    last = point;
    if (metres >= JOIN_AHEAD_M || point === rest.at(-1)) points.push({ x: point[0], z: point[1] });
  }
  return { points, metres };
}

const turned = (a: number, b: number): number =>
  Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

/** Tells what `tide_carry` says now. */
function tell(ctx: SimContext, entity: EntityId): void {
  ctx.bus.emit('tide.carry_changed', { entity, carry: tideCarryOf(ctx, entity) });
}

/** @internal The four seconds are over without a ride; they begin anew. */
export function stopWaiting(ctx: SimContext, entity: EntityId): void {
  if (!ctx.world.exists(entity) || !ctx.world.has(entity, TideWait)) return;
  ctx.world.remove(entity, TideWait);
  tell(ctx, entity);
}

/** @internal The character steps off, wherever it is; no-op while it does not ride. */
export function endRide(ctx: SimContext, entity: EntityId): void {
  const { bus, world } = ctx;
  if (!world.exists(entity) || !world.has(entity, TideRide)) return;
  world.remove(entity, TideRide);
  if (isCarried(world, entity)) stopMoving(ctx, entity);
  bus.emit('tide.ride_changed', { entity, riding: false });
}

const isCarried = (world: World, entity: EntityId): boolean =>
  world.get(entity, MovePath)?.ride === true;

/**
 * @internal One tick of a character that rides: true = it rides on. Looked at every tick instead of listening: whatever replaced or took away its path,
 * whatever it does now and a current that stands or turns all end it.
 */
export function ridesOn(ctx: SimContext, sea: Sea | null, entity: EntityId): boolean {
  const { world } = ctx;
  const flow = world.get(entity, TideRide)?.flow;
  if (flow === undefined) return false;
  if (isCarried(world, entity) && sea?.now.flow === flow && letsItselfBeCarried(ctx, entity)) {
    return true;
  }
  endRide(ctx, entity);
  return false;
}

/** Does the way of an own click lead out of running gullies within `seconds`? One that ends in a gully does not. */
function leavesWithin(
  { world }: SimContext,
  sea: Sea,
  entity: EntityId,
  from: Position,
  seconds: number,
): boolean {
  const path = world.get(entity, MovePath);
  if (!path || path.by !== undefined || path.ride) return false;
  let left = path.speed * seconds;
  let last: { x: number; z: number } = from;
  for (const next of path.waypoints) {
    const metres = Math.hypot(next.x - last.x, next.z - last.z);
    const steps = Math.ceil(Math.min(metres, left) / LOOK_AHEAD_M);
    for (let step = 1; step <= steps; step++) {
      const t = Math.min(1, (step * LOOK_AHEAD_M) / metres);
      const at = { x: last.x + (next.x - last.x) * t, z: last.z + (next.z - last.z) * t };
      if (floodedAt(sea, at) !== 'gully') return true;
    }
    left -= metres;
    if (left <= 0) return false;
    last = next;
  }
  return false;
}

/** @internal One tick of a character that does not ride: does it stand in a running gully, and for how long? */
export function waitForCurrent(
  ctx: SimContext,
  sea: Sea,
  zoneId: string,
  entity: EntityId,
  position: Position,
): void {
  const { bus, clock, world } = ctx;
  const { flow } = sea.now;
  if (flow === 0 || floodedAt(sea, position) !== 'gully' || !letsItselfBeCarried(ctx, entity)) {
    return stopWaiting(ctx, entity);
  }
  const spot = nearestGully(gulliesOf(ctx, zoneId), position.x, position.z);
  const ahead = spot && lineAhead(spot, flow, position);
  if (!spot || !ahead || ahead.metres < LEAST_RIDE_M) return stopWaiting(ctx, entity);
  const dir = flowHeading(spot, flow);
  const gully = spot.gully.id;
  const wait = world.get(entity, TideWait);
  // A current that turned round begins anew.
  if (!wait || turned(dir, wait.dir) > Math.PI / 2) {
    world.add(entity, TideWait, { gully, dir, sinceMs: clock.nowMs });
    return tell(ctx, entity);
  }
  if (clock.nowMs - wait.sinceMs < sea.rules.carry_after_s * 1000) {
    if (wait.gully === gully && turned(dir, wait.dir) < TURNED) return;
    world.add(entity, TideWait, { ...wait, gully, dir });
    return tell(ctx, entity);
  }
  // The ring stays full for these two seconds: he is out before they are over, or it takes him all the same.
  const leftS = NEARLY_OUT_S + sea.rules.carry_after_s - (clock.nowMs - wait.sinceMs) / 1000;
  if (leftS > 0 && leavesWithin(ctx, sea, entity, position, leftS)) return;
  const taken = ride(ctx, entity, ahead.points, {
    speedMps: sea.rules.ride_mps,
    by: TIDE_MODULE_ID,
  });
  stopWaiting(ctx, entity);
  if (!taken.ok) return;
  world.add(entity, TideRide, { gully, flow });
  bus.emit('tide.ride_changed', { entity, riding: true });
}
