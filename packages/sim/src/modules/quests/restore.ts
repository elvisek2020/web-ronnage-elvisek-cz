/** From stored rows to a log that fits today's content (docs/milestones/M6.1.md §3 rule 12). */
import { isContractId, type ContentBundle } from '@ronnage/content-schema';
import { objectiveNeed, type QuestProgress } from '@ronnage/shared';
import type { QuestLog } from './components';
import { taskOf } from './state';
import { questKeyOf, type QuestRestorePayload, type QuestRow } from './types';

/** Clamps a stored row: a removed stage → the last one, a lowered count → the new need. */
function progressOf(content: ContentBundle, row: QuestRow): QuestProgress | undefined {
  const task = taskOf(content, row.questId);
  if (!task) return undefined;
  const stage = Math.min(row.stage, task.stages.length - 1);
  const counts: Record<string, number> = {};
  const points: Record<string, number[]> = {};
  for (const objective of task.stages.slice(0, stage + 1).flat()) {
    const { id, kind } = objective;
    const have = Object.hasOwn(row.counts, id) ? (row.counts[id] ?? 0) : 0;
    if (kind === 'deliver' || have <= 0) continue;
    counts[id] = Math.min(have, objectiveNeed(objective));
    if (kind !== 'use' || !Object.hasOwn(row.points, id)) continue;
    const known = content.quests?.objects.find((object) => object.id === objective.object);
    const used = (row.points[id] ?? []).filter((point) => point < (known?.points.length ?? 0));
    points[id] = [...new Set(used)];
  }
  // M4.18: only of objectives the quest still has; `countHunts` clamps to today's `after`.
  const hunt = Object.entries(row.hunt ?? {}).filter(
    ([id, kills]) => kills > 0 && task.stages.flat().some((objective) => objective.id === id),
  );
  return {
    stage,
    counts,
    points,
    period: row.period,
    ...(hunt.length > 0 ? { hunt: Object.fromEntries(hunt) } : {}),
  };
}

/** The log of a complete `quests.restore`; ids the content does not know are left out. */
export function restoredLog(
  content: ContentBundle,
  payload: Pick<QuestRestorePayload, 'active' | 'done' | 'doneToday'>,
  paid: QuestLog['paid'],
): Pick<QuestLog, 'active' | 'done' | 'doneToday' | 'unknown'> {
  const done = new Set(payload.done.filter((id) => taskOf(content, id)?.quest));
  const doneToday = new Map<string, string>();
  for (const { questId, period } of payload.doneToday) {
    if (!taskOf(content, questId)?.board) continue;
    if (period > (doneToday.get(questId) ?? '')) doneToday.set(questId, period);
  }
  const active = new Map<string, QuestProgress>();
  for (const row of payload.active) {
    const finished = isContractId(row.questId)
      ? doneToday.get(row.questId) === row.period
      : done.has(row.questId);
    // Never running and finished at once; a finished one never comes back.
    if (finished || paid.has(questKeyOf(row.questId, row.period))) continue;
    const progress = progressOf(content, row);
    if (progress) active.set(row.questId, progress);
  }
  return { active, done, doneToday, unknown: false };
}
