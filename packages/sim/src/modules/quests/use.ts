/** The channel at a quest object (docs/milestones/M6.1.md §6 "Use of an object"). */
import type { QuestObject } from '@ronnage/content-schema';
import { objectiveState } from '@ronnage/shared';
import type { EntityId, SimContext } from '../../core';
import { isEventObject, isEventPointOpen, useEventObject } from '../events';
import { Position } from '../spatial';
import { QuestUse } from './components';
import { advance, runningIds, runningQuest, settle } from './progress';
import type { SimQuestUseEndReason } from './types';

/** Running quests whose current stage still needs a point of `objectId`, with their free points. */
function openUses(ctx: SimContext, entity: EntityId, object: Pick<QuestObject, 'id' | 'points'>) {
  return runningIds(ctx, entity).flatMap((questId) => {
    const running = runningQuest(ctx, entity, questId);
    return (running?.objectives ?? []).flatMap((objective) => {
      if (!running || objective.kind !== 'use' || objective.object !== object.id) return [];
      if (objectiveState(objective, running.progress, () => 0).done) return [];
      const used = running.progress.points[objective.id] ?? [];
      const free = object.points.flatMap((_, point) => (used.includes(point) ? [] : [point]));
      return [{ questId, objective, free }];
    });
  });
}

/** The point a channel starts at, and how long it takes: the nearest free one in reach (ties: content order). */
export function pointToUse(
  ctx: SimContext,
  entity: EntityId,
  objectId: string,
): { point: number; useMs: number } | 'not_needed' | 'too_far' {
  const { quests } = ctx.content;
  const object = quests?.objects.find((entry) => entry.id === objectId);
  if (!quests || !object) return 'not_needed';
  const free = new Set(openUses(ctx, entity, object).flatMap((use) => use.free));
  if (free.size === 0) return 'not_needed';
  const { x, z } = ctx.world.require(entity, Position);
  const near = object.points
    .map((point, index) => ({ index, distance: Math.hypot(point.x - x, point.z - z) }))
    .filter(({ distance }) => distance <= quests.rules.use_radius_m)
    .sort((a, b) => a.distance - b.distance || a.index - b.index);
  if (near.length === 0) return 'too_far';
  const nearest = near.find(({ index }) => free.has(index));
  return nearest
    ? { point: nearest.index, useMs: Math.round(quests.rules.use_s * 1000) }
    : 'not_needed';
}

/** Ends a running channel without counting it; false (no event) without one. */
export function interruptUse(
  ctx: SimContext,
  entity: EntityId,
  reason: Exclude<SimQuestUseEndReason, 'done'>,
): boolean {
  const { world, bus } = ctx;
  const use = world.exists(entity) ? world.get(entity, QuestUse) : undefined;
  if (!use) return false;
  world.remove(entity, QuestUse);
  bus.emit('quests.use_ended', { entity, objectId: use.objectId, reason });
  return true;
}

/** After the log changed under a channel (abandon, restore, resync): nobody needs it, it ends. */
export function dropUnneededUse(ctx: SimContext, entity: EntityId): void {
  const use = ctx.world.get(entity, QuestUse);
  if (!use) return;
  if (isEventObject(ctx, use.objectId)) {
    if (!isEventPointOpen(ctx, use.objectId, use.point)) interruptUse(ctx, entity, 'cancelled');
    return;
  }
  const object = ctx.content.quests?.objects.find((entry) => entry.id === use.objectId);
  const needed =
    object !== undefined &&
    openUses(ctx, entity, object).some(({ free }) => free.includes(use.point));
  if (!needed) interruptUse(ctx, entity, 'cancelled');
}

/** R2.3: a point of an event is used up for everybody, so whoever still worked at it is done as well and has the same part. */
function completeEventUse(ctx: SimContext, objectId: string, point: number): void {
  const { world, bus } = ctx;
  const entities = world.query(QuestUse).filter((entity) => {
    const use = world.require(entity, QuestUse);
    return use.objectId === objectId && use.point === point;
  });
  for (const entity of entities) world.remove(entity, QuestUse);
  const reason = useEventObject(ctx, entities, objectId, point) ? 'done' : 'cancelled';
  for (const entity of entities) bus.emit('quests.use_ended', { entity, objectId, reason });
}

/** The channel ran through: every running quest that needs this point counts it. */
export function completeUse(ctx: SimContext, entity: EntityId): void {
  const { world, bus, content } = ctx;
  const { objectId, point } = world.require(entity, QuestUse);
  if (isEventObject(ctx, objectId)) return completeEventUse(ctx, objectId, point);
  const object = content.quests?.objects.find((entry) => entry.id === objectId);
  const uses = object ? openUses(ctx, entity, object) : [];
  world.remove(entity, QuestUse);
  const counted = uses.filter(({ free }) => free.includes(point));
  for (const { questId, objective } of counted) advance(ctx, entity, questId, objective, point);
  for (const questId of new Set(counted.map((use) => use.questId))) {
    settle(ctx, entity, questId, true);
  }
  bus.emit('quests.use_ended', {
    entity,
    objectId,
    reason: counted.length > 0 ? 'done' : 'cancelled',
  });
}
