/**
 * M6.1 (docs/milestones/M6.1.md §9.5): what the quests put on the minimap, the compass and the atlas:
 * marks of people, the areas of the tracked quests and the one place the first of them points at. Pure
 * views of the store; the drawing is in `quest-draw.ts` and in the maps themselves.
 */
import { questTextKey, type QuestHint } from '@ronnage/content-schema';
import {
  isReady,
  objectiveState,
  questTaskOf,
  runningMark,
  type QuestMarkKind,
} from '@ronnage/shared';
import type { GroundPoint } from '../../npc/contracts';
import type { QuestLead, QuestStore, QuestTarget } from '../../quests/contracts';
import { isHere, metresTo, openHints } from '../../quests/quest-target';

/**
 * Marks of people on a map; easy quests only when asked for (switch of the atlas). „Later“ is no mark:
 * the drawing of the trade says more to somebody who looks for a shop.
 */
export function peopleMarks(
  store: Pick<QuestStore, 'markOf'>,
  npcIds: readonly string[],
  easy = false,
): Map<string, QuestMarkKind> {
  const marks = new Map<string, QuestMarkKind>();
  for (const id of npcIds) {
    const mark = store.markOf(id);
    if (mark && mark.kind !== 'soon' && (easy || !mark.trivial)) marks.set(id, mark.kind);
  }
  return marks;
}

/** One place of a tracked quest on the atlas. */
export interface QuestPlace {
  readonly questId: string;
  /** Place in the tracker, from 1. */
  readonly number: number;
  readonly nameKey: string;
  readonly hint: QuestHint;
}

/** Everything the tracked quests still want, in the order of the tracker: every open hint. */
export function trackedPlaces(
  store: Pick<QuestStore, 'catalog' | 'who' | 'tracked' | 'bagCount'>,
): QuestPlace[] {
  const { catalog } = store;
  const who = store.who();
  if (!catalog || !who) return [];
  return store.tracked().flatMap((questId, index) => {
    const task = questTaskOf(catalog, questId);
    const progress = who.active.get(questId);
    // Whoever takes the finished quest carries the mark „ready“.
    if (!task || !progress || isReady(task, progress, store.bagCount)) return [];
    const nameKey = questTextKey(questId, 'name');
    return (task.stages[progress.stage] ?? [])
      .filter((objective) => !objectiveState(objective, progress, store.bagCount).done)
      .flatMap(({ id }) => openHints(catalog, questId, id, progress))
      .map((hint) => ({ questId, number: index + 1, nameKey, hint }));
  });
}

/** One tracked quest as the side panel of the atlas lists it. */
export interface TrackedQuest {
  readonly questId: string;
  /** Place in the tracker, from 1; the same number stands on the map. */
  readonly number: number;
  readonly nameKey: string;
  readonly kind: QuestMarkKind;
  target(from: GroundPoint): QuestTarget | null;
}

export function trackedQuests(
  store: Pick<QuestStore, 'catalog' | 'who' | 'tracked' | 'bagCount' | 'targetOf'>,
): TrackedQuest[] {
  const { catalog } = store;
  const who = store.who();
  if (!catalog || !who) return [];
  return store.tracked().flatMap((questId, index): TrackedQuest[] => {
    const task = questTaskOf(catalog, questId);
    const progress = who.active.get(questId);
    if (!task || !progress) return [];
    return [
      {
        questId,
        number: index + 1,
        nameKey: questTextKey(questId, 'name'),
        kind: runningMark(task.kind, isReady(task, progress, store.bagCount)),
        target: (from) => store.targetOf(questId, from),
      },
    ];
  });
}

/** Where a line of the tracker goes on, seen from the character. */
export interface QuestGoal extends QuestTarget {
  /** The same drawing as in the tracker, the list and above the person. */
  readonly kind: QuestMarkKind;
  /** Metres to the edge, 0 = the character stands there. */
  readonly metres: number;
}

export interface QuestGoals {
  /** The first line of the tracker, also when the character stands there (its area on the minimap). */
  readonly first: QuestGoal | null;
  /** The first line the character is not at yet: compass and rim of the minimap point there. */
  readonly next: QuestGoal | null;
}

export function questGoals(store: Pick<QuestStore, 'leads'>, from: GroundPoint): QuestGoals {
  let first: QuestGoal | null = null;
  for (const lead of store.leads()) {
    const goal = goalOf(lead, from);
    if (!goal) continue;
    first ??= goal;
    if (!isHere(goal.metres)) return { first, next: goal };
  }
  return { first, next: null };
}

function goalOf(lead: QuestLead, from: GroundPoint): QuestGoal | null {
  const target = lead.target(from);
  return target && { ...target, kind: lead.kind, metres: metresTo(target, from) };
}
