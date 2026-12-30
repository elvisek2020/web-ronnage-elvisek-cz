import type { Waystone, Zone } from '@ronnage/content-schema';
import { metresFromStone } from '@ronnage/shared';
import type { EntityId, SimContext } from '../../core';
import { InZone, isInsideZone, isWalkable, navGridFor } from '../spatial';
import { TravelChannel } from './components';
import type { SimTravelEndReason } from './types';

/** @internal The zone of an entity with InZone, when the content knows it. */
export function zoneOf(
  ctx: Pick<SimContext, 'world' | 'content'>,
  entity: EntityId,
): Zone | undefined {
  const zoneId = ctx.world.get(entity, InZone)?.zoneId;
  return zoneId !== undefined && Object.hasOwn(ctx.content.zones, zoneId)
    ? ctx.content.zones[zoneId]
    : undefined;
}

/** Euclidean XZ distance. */
export function distance(ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  return Math.sqrt(dx * dx + dz * dz);
}

/** @internal From a stone to a point: out of a castle by its way down (`metresFromStone`). */
export function wayFromStone(zone: Zone, stone: Waystone, x: number, z: number): number {
  const areas = zone.areas.map(({ rect, way_in: way }) => ({ rect, way }));
  return metresFromStone(stone, { x, z }, areas);
}

/**
 * @internal The discovered stone nearest to (x, z) within `radius` (ties: content order), or null.
 * `known` = ids the character knows (stored + `known_by_default`).
 */
export function nearestKnownStone(
  zone: Zone,
  known: readonly string[],
  x: number,
  z: number,
  radius: number,
): Waystone | null {
  let best: Waystone | null = null;
  let bestD = Number.POSITIVE_INFINITY;
  for (const stone of zone.waystones ?? []) {
    if (!known.includes(stone.id)) continue;
    const d = wayFromStone(zone, stone, x, z);
    if (d <= radius && d < bestD) {
      best = stone;
      bestD = d;
    }
  }
  return best;
}

/**
 * @internal Ends a running channel with an interrupt `reason` (no cooldown) and emits
 * `travel.ended`. No-op (false) without a channel.
 */
export function interruptChannel(
  ctx: SimContext,
  entity: EntityId,
  reason: Exclude<SimTravelEndReason, 'arrived'>,
): boolean {
  const { world } = ctx;
  if (!world.exists(entity)) return false;
  const channel = world.get(entity, TravelChannel);
  if (!channel) return false;
  world.remove(entity, TravelChannel);
  ctx.bus.emit('travel.ended', { entity, ...tripOf(channel), reason, cooldownUntilMs: 0 });
  return true;
}

/** @internal What an event says about the way a channel leads. */
export const tripOf = ({
  to,
  portal,
  meet,
}: TravelChannel): Pick<TravelChannel, 'to' | 'portal' | 'meet'> => ({
  to,
  ...(portal ? { portal } : {}),
  ...(meet ? { meet } : {}),
});

/** Angles per ring of the landing scan. */
export const RING_ANGLES = 16;
/** Radial step of the landing ring scan (m). */
export const RING_STEP_M = 0.5;
/** Golden-ratio fraction: spreads the start angle of the ring scan per entity. */
export const RING_PHASE = 0.618034;

/** @internal Start angle of the landing ring scan in turns: `(entity × 0.618034) mod 1`. */
export function ringPhase(entity: EntityId): number {
  const t = (entity * RING_PHASE) % 1;
  return t < 0 ? t + 1 : t;
}

/**
 * @internal Candidate landing points around a stone in scan order: radii `min → max` in 0.5 m
 * steps (outer loop), 16 angles from `ringPhase(entity)` (inner loop; heading convention: 0 = +z,
 * a quarter turn = +x). Deterministic, no rng.
 */
export function ringPoints(
  entity: EntityId,
  centre: { x: number; z: number },
  ring: { min: number; max: number },
): { x: number; z: number }[] {
  const points: { x: number; z: number }[] = [];
  const phase = ringPhase(entity);
  const steps = Math.floor((ring.max - ring.min) / RING_STEP_M + 1e-9);
  for (let s = 0; s <= steps; s++) {
    const r = ring.min + s * RING_STEP_M;
    for (let k = 0; k < RING_ANGLES; k++) {
      const turns = phase + k / RING_ANGLES;
      const a = turns * 2 * Math.PI;
      points.push({ x: centre.x + r * Math.sin(a), z: centre.z + r * Math.cos(a) });
    }
  }
  return points;
}

/**
 * @internal Where a trip to `stone` ends (`travel.channel` and `travel.jump`): the first walkable point
 * of its landing ring in scan order, else the stone itself (`teleport` snaps it to free ground).
 */
export function landingAt(
  ctx: Pick<SimContext, 'content'>,
  entity: EntityId,
  zone: Zone,
  stone: { x: number; z: number },
  ring: { min: number; max: number },
): { x: number; z: number } {
  const grid = navGridFor(ctx.content, zone.id);
  return (
    ringPoints(entity, stone, ring).find(
      (p) => isInsideZone(zone, p.x, p.z) && isWalkable(grid, p.x, p.z),
    ) ?? { x: stone.x, z: stone.z }
  );
}
