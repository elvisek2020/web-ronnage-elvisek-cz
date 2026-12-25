/**
 * M6.1 (docs/milestones/M6-UI.md §8 U10): the quest rows of a person in the dialogue. M4.17 (M4.17.md
 * §D): in the groups story, side quests, contracts; inside a group ready first, then new, running, soon.
 * M4.20: `PLACE` says what can be done with one here. Pure.
 */
import {
  contractAvailability,
  contractsOfDay,
  objectiveState,
  questAvailability,
  runningMark,
  type QuestMarkKind,
  type QuestTask,
} from '@ronnage/shared';
import { DIALOGUE_GROUPS, type QuestGroup, type QuestPlace } from '../npc/contracts';
import type { QuestLogStore } from './quest-store';

/** The group of a task kind. */
export const QUEST_GROUP = {
  main: 'story',
  side: 'side',
  contract: 'contracts',
} as const satisfies Record<QuestTask['kind'], QuestGroup>;

export type QuestRowKind = Exclude<QuestMarkKind, 'done'>;
export interface QuestRow {
  /** M4.17: by the quest itself, also for a finished or a later one. */
  group: QuestGroup;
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
/** M4.20: to hand in, to take, or only a grey line of the window. */
export const PLACE = {
  ready: 'hand_in',
  main: 'take',
  side: 'take',
  daily: 'take',
  main_run: 'running',
  active: 'running',
  daily_run: 'running',
  soon: 'locked',
} as const satisfies Record<QuestRowKind, QuestPlace>;

export function questRows(
  npcId: string,
  store: Pick<QuestLogStore, 'catalog' | 'who' | 'task' | 'isReady' | 'bagCount'>,
): QuestRow[] {
  const { catalog } = store;
  const who = store.who();
  if (!catalog || !who) return [];
  const rows: QuestRow[] = [];
  const add = (task: QuestTask['kind'], questId: string, kind: QuestRowKind, minLevel: number) =>
    rows.push({ group: QUEST_GROUP[task], questId, kind, minLevel });

  for (const [questId, progress] of who.active) {
    const task = store.task(questId);
    if (!task) continue;
    const waits = (task.stages[progress.stage] ?? []).some(
      (objective) =>
        objective.kind === 'talk' &&
        objective.npc === npcId &&
        !objectiveState(objective, progress, store.bagCount).done,
    );
    if (task.turnIn === npcId && store.isReady(questId))
      add(task.kind, questId, 'ready', task.minLevel);
    else if (waits || task.turnIn === npcId || task.giver === npcId) {
      add(task.kind, questId, runningMark(task.kind, false) as QuestRowKind, task.minLevel);
    }
  }
  for (const quest of catalog.quests) {
    if (quest.giver !== npcId) continue;
    const state = questAvailability(quest, who, catalog.rules);
    if (state === 'available') add(quest.category, quest.id, quest.category, quest.min_level);
    else if (state === 'soon') add(quest.category, quest.id, 'soon', quest.min_level);
  }
  for (const board of catalog.boards) {
    if (board.npc !== npcId) continue;
    for (const contract of contractsOfDay(board, who.day)) {
      if (contractAvailability(board, contract, who, catalog.rules) === 'available') {
        add('contract', contract.id, 'daily', contract.min_level);
      }
    }
  }
  const place = ({ group, kind }: QuestRow) =>
    DIALOGUE_GROUPS.indexOf(group) * ORDER.length + ORDER.indexOf(kind);
  return rows.sort((a, b) => place(a) - place(b));
}
