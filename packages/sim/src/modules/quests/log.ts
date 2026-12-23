import { acceptedTodayOf, type QuestProgress } from '@ronnage/shared';
import type { EntityId, World } from '../../core';
import { QuestLog } from './components';
import { questsStateOf } from './state';

/** The empty, closed log of a character that just entered: it opens with `quests.restore`. */
export const CLOSED_LOG: QuestLog = {
  active: new Map(),
  done: new Set(),
  doneToday: new Map(),
  acceptedToday: 0,
  paid: new Set(),
  unknown: true,
};

/** Contracts finished that belong to `day`. */
export function finishedOn(log: Pick<QuestLog, 'doneToday'>, day: string): Set<string> {
  const ids = new Set<string>();
  if (day === '') return ids;
  for (const [id, period] of log.doneToday) if (period === day) ids.add(id);
  return ids;
}

/** The log while it is open (loaded), undefined otherwise. */
export function openLogOf(world: World, entity: EntityId): QuestLog | undefined {
  const log = world.exists(entity) ? world.get(entity, QuestLog) : undefined;
  return log && !log.unknown ? log : undefined;
}

/** Replaces fields of the log; `acceptedToday` always follows from the rest. */
export function writeLog(
  world: World,
  entity: EntityId,
  changes: Partial<Omit<QuestLog, 'acceptedToday'>>,
): void {
  const log = { ...world.require(entity, QuestLog), ...changes };
  const { day } = questsStateOf(world);
  const acceptedToday = acceptedTodayOf({
    active: log.active,
    day,
    doneToday: finishedOn(log, day),
  });
  world.add(entity, QuestLog, { ...log, acceptedToday });
}

/** Sets the progress of a running quest (its place in the order of acceptance stays). */
export function writeProgress(
  world: World,
  entity: EntityId,
  questId: string,
  progress: QuestProgress,
): void {
  const active = new Map(world.require(entity, QuestLog).active);
  active.set(questId, progress);
  writeLog(world, entity, { active });
}

/** Takes a quest out of the running ones. */
export function removeActive(world: World, entity: EntityId, questId: string): void {
  const active = new Map(world.require(entity, QuestLog).active);
  if (active.delete(questId)) writeLog(world, entity, { active });
}
