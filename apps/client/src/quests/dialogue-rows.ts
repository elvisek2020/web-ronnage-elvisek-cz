/**
 * M6.1 (docs/milestones/M6-UI.md §8 U10): the quest rows of a person in the dialogue, in one list:
 * ready, new story, new side quest, running, contracts of the day, soon. Pure.
 */
import {
  contractAvailability,
  contractsOfDay,
  objectiveState,
  questAvailability,
  runningMark,
  type QuestMarkKind,
} from '@ronnage/shared';
import type { QuestLogStore } from './quest-store';

export type QuestRowKind = Exclude<QuestMarkKind, 'done'>;
export interface QuestRow {
  questId: string;
  kind: QuestRowKind;
  minLevel: number;
}

const ORDER: readonly QuestRowKind[] = [
  'ready',
  'main',
  'side',
  'main_run',
  'active',
  'daily_run',
  'daily',
  'soon',
];
const RUNNING: ReadonlySet<QuestRowKind> = new Set(['main_run', 'active', 'daily_run']);
/** The quest of the row runs and is not finished: the person has a word about it. */
export const isRunningRow = ({ kind }: Pick<QuestRow, 'kind'>): boolean => RUNNING.has(kind);

export function questRows(
  npcId: string,
  store: Pick<QuestLogStore, 'catalog' | 'who' | 'task' | 'isReady' | 'bagCount'>,
): QuestRow[] {
  const { catalog } = store;
  const who = store.who();
  if (!catalog || !who) return [];
  const rows: QuestRow[] = [];
  const add = (questId: string, kind: QuestRowKind, minLevel: number) =>
    rows.push({ questId, kind, minLevel });

  for (const [questId, progress] of who.active) {
    const task = store.task(questId);
    if (!task) continue;
    const waits = (task.stages[progress.stage] ?? []).some(
      (objective) =>
        objective.kind === 'talk' &&
        objective.npc === npcId &&
        !objectiveState(objective, progress, store.bagCount).done,
    );
    if (task.turnIn === npcId && store.isReady(questId)) add(questId, 'ready', task.minLevel);
    else if (waits || task.turnIn === npcId || task.giver === npcId) {
      add(questId, runningMark(task.kind, false) as QuestRowKind, task.minLevel);
    }
  }
  for (const quest of catalog.quests) {
    if (quest.giver !== npcId) continue;
    const state = questAvailability(quest, who, catalog.rules);
    if (state === 'available') add(quest.id, quest.category, quest.min_level);
    else if (state === 'soon') add(quest.id, 'soon', quest.min_level);
  }
  for (const board of catalog.boards) {
    if (board.npc !== npcId) continue;
    for (const contract of contractsOfDay(board, who.day)) {
      if (contractAvailability(board, contract, who, catalog.rules) === 'available') {
        add(contract.id, 'daily', contract.min_level);
      }
    }
  }
  return rows.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
}
