import type { QuestWho } from '@ronnage/shared';
import type { EntityId, World } from '../../core';
import { Player } from '../presence';
import { Level } from '../progression';
import { QuestLog, QuestUse } from './components';
import { finishedOn, openLogOf } from './log';
import { questsStateOf } from './state';
import type { QuestUseState } from './types';

/** The log of a player, undefined without quest content or for any other entity. */
export function questLogOf(world: World, entity: EntityId): QuestLog | undefined {
  return world.exists(entity) ? world.get(entity, QuestLog) : undefined;
}

/** The contract day of the zone, '' before the first `quests.day_changed`. */
export function questDayOf(world: World): string {
  return questsStateOf(world).day;
}

/** What the shared functions need to know about a player; undefined while its log is unknown. */
export function questWhoOf(world: World, entity: EntityId): QuestWho | undefined {
  const log = openLogOf(world, entity);
  const player = log && world.get(entity, Player);
  if (!player) return undefined;
  const day = questDayOf(world);
  return {
    level: world.get(entity, Level)?.level ?? 1,
    classId: player.classId,
    done: log.done,
    active: log.active,
    day,
    doneToday: finishedOn(log, day),
    acceptedToday: log.acceptedToday,
  };
}

/** True while the character channels at a quest object. */
export function isUsingQuestObject(world: World, entity: EntityId): boolean {
  return world.exists(entity) && world.has(entity, QuestUse);
}

/** The channel relative to `nowMs` (zeros without one). */
export function questUseStateOf(world: World, entity: EntityId, nowMs: number): QuestUseState {
  const use = world.exists(entity) ? world.get(entity, QuestUse) : undefined;
  if (!use) return { objectId: null, castMs: 0, remainingMs: 0 };
  return {
    objectId: use.objectId,
    castMs: use.endsMs - use.startedMs,
    remainingMs: Math.max(0, use.endsMs - nowMs),
  };
}
