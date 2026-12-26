/**
 * R2.4 (docs/modules/client-encounters.md): what the fire in a bowl wants from this character. The server alone lets a fight begin; here the
 * own quest log says whether it is worth asking. Pure.
 */
import type { QuestObjective } from '@ronnage/content-schema';
import { objectiveState, type QuestProgress, type QuestTask, type QuestWho } from '@ronnage/shared';

/** The parts of the quest log this asks (`QuestLogStore`). */
export interface LogView {
  who(): Pick<QuestWho, 'active' | 'done'> | null;
  task(questId: string): Pick<QuestTask, 'stages'> | null;
}

const isFight = (objective: QuestObjective, encounterId: string): boolean =>
  objective.kind === 'encounter' && objective.encounter === encounterId;

/** An open objective for this encounter in the stage that runs, of a quest or a contract. */
export function isWanted(log: LogView | null | undefined, encounterId: string): boolean {
  const who = log?.who();
  if (!log || !who) return false;
  return [...who.active].some(([questId, progress]: [string, QuestProgress]) =>
    (log.task(questId)?.stages[progress.stage] ?? []).some(
      (objective) =>
        isFight(objective, encounterId) && !objectiveState(objective, progress, () => 0).done,
    ),
  );
}

/** He was let go once: a quest that asked for it is done, or one that runs is past it. */
export function isOver(log: LogView | null | undefined, encounterId: string): boolean {
  const who = log?.who();
  if (!log || !who) return false;
  const won = (questId: string, progress: QuestProgress | null) =>
    (log.task(questId)?.stages ?? []).some((objectives, stage) =>
      objectives.some(
        (objective) =>
          isFight(objective, encounterId) &&
          (progress === null ||
            progress.stage > stage ||
            objectiveState(objective, progress, () => 0).done),
      ),
    );
  return (
    [...who.done].some((questId) => won(questId, null)) ||
    [...who.active].some(([questId, progress]) => won(questId, progress))
  );
}

/**
 * He went out, and a quest that runs still has something to lay into his fire: until then it only glows. The end of the story is that
 * moment, not the last blow.
 */
export function waitsForThings(log: LogView | null | undefined, encounterId: string): boolean {
  const who = log?.who();
  if (!log || !who) return false;
  return [...who.active].some(([questId, progress]: [string, QuestProgress]) => {
    const stages = log.task(questId)?.stages ?? [];
    return (
      stages
        .slice(0, progress.stage)
        .some((past) => past.some((one) => isFight(one, encounterId))) &&
      (stages[progress.stage] ?? []).some(
        (one) => one.kind === 'use' && !objectiveState(one, progress, () => 0).done,
      )
    );
  });
}
