import type { ContentBundle, ZoneLamps } from '@ronnage/content-schema';
import type { EntityId, SimContext } from '../../core';
import { InZone, Position } from '../spatial';
import { Mob } from '../spawn';
import { litLampsOf } from './state';
import type { LampAnswer, LampsView } from './types';

const groupsOf = ({ zones }: ContentBundle, zoneId: string): readonly ZoneLamps[] =>
  (Object.hasOwn(zones, zoneId) ? zones[zoneId]?.lamps : undefined) ?? [];
const groupOf = (content: ContentBundle, zoneId: string, id: string): ZoneLamps | undefined =>
  groupsOf(content, zoneId).find((group) => group.id === id);
const burning = (
  { clock, world }: Pick<SimContext, 'clock' | 'world'>,
  zoneId: string,
  id: string,
) =>
  [...(litLampsOf(world).get(`${zoneId}:${id}`) ?? [])].filter(
    ([, untilMs]) => untilMs > clock.nowMs,
  );

/** Whether an id names a group of lamps of some zone. */
export function isLamp({ content }: Pick<SimContext, 'content'>, objectId: string): boolean {
  return Object.keys(content.zones).some((zoneId) => groupOf(content, zoneId, objectId));
}

/**
 * The lamp a character would light now: the nearest in reach that is out, else the one in reach that burns shortest. Null = no such group in its
 * zone. Asks nothing about the character: the channel belongs to `quests`.
 */
export function lampToLight(
  ctx: SimContext,
  entity: EntityId,
  objectId: string,
): LampAnswer | null {
  const zoneId = ctx.world.get(entity, InZone)?.zoneId;
  const group = zoneId === undefined ? undefined : groupOf(ctx.content, zoneId, objectId);
  if (!group || zoneId === undefined) return null;
  const { x, z } = ctx.world.require(entity, Position);
  const until = new Map(burning(ctx, zoneId, objectId));
  const [best] = group.points
    .map((at, point) => ({
      point,
      untilMs: until.get(point) ?? 0,
      metres: Math.hypot(at.x - x, at.z - z),
    }))
    .filter(({ metres }) => metres <= group.use_radius_m)
    .sort((a, b) => a.untilMs - b.untilMs || a.metres - b.metres || a.point - b.point);
  return best ? { point: best.point, useMs: Math.round(group.use_s * 1000) } : 'too_far';
}

/** A channel ran through: the lamp burns for its whole time. False = there is none. */
export function lightLamp(
  ctx: SimContext,
  zoneId: string,
  objectId: string,
  point: number,
): boolean {
  const group = groupOf(ctx.content, zoneId, objectId);
  if (!group || point < 0 || point >= group.points.length) return false;
  const lit = litLampsOf(ctx.world);
  const key = `${zoneId}:${objectId}`;
  const own = lit.get(key) ?? new Map<number, number>();
  lit.set(key, own.set(point, ctx.clock.nowMs + group.burn_s * 1000));
  ctx.bus.emit('lamps.changed', { zoneId, id: objectId });
  return true;
}

/** Every group of the zone, for whoever comes in and after a change. */
export function lampsIn(
  ctx: Pick<SimContext, 'clock' | 'content' | 'world'>,
  zoneId: string,
): LampsView[] {
  return groupsOf(ctx.content, zoneId).map(({ id }) => ({
    id,
    lit: burning(ctx, zoneId, id)
      .map(([point, untilMs]) => ({ point, leftMs: Math.round(untilMs - ctx.clock.nowMs) }))
      .sort((a, b) => a.point - b.point),
  }));
}

/** Whether a creature leaves out a skill now, because every lamp of a group that quiets it burns. */
export function isQuieted(ctx: SimContext, entity: EntityId, skillId: string): boolean {
  const { content, world } = ctx;
  const zoneId = world.get(entity, InZone)?.zoneId;
  const templateId = world.get(entity, Mob)?.templateId;
  if (zoneId === undefined || templateId === undefined) return false;
  return groupsOf(content, zoneId).some(
    ({ id, points, quiets }) =>
      quiets.mob === templateId &&
      quiets.skill === skillId &&
      burning(ctx, zoneId, id).length === points.length,
  );
}
