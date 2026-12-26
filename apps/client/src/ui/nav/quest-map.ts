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
import type { QuestHuntView, QuestLead, QuestStore, QuestTarget } from '../../quests/contracts';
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
  /** Place in the tracker, from 1; 0 = not tracked (the ground of a rare hunt, M4.18). */
  readonly number: number;
  readonly nameKey: string;
  readonly hint: QuestHint;
}

/** R2.4: a place of a quest behind an arch is marked at the arch while the character is on this side of it. */
export type ArchTo = (goal: GroundPoint) => GroundPoint | null;

function atArch(hint: QuestHint, archTo: ArchTo): QuestHint {
  const middle =
    hint.shape === 'rect' ? { x: hint.x + hint.width / 2, z: hint.z + hint.depth / 2 } : hint;
  const arch = archTo(middle);
  return arch ? { shape: 'point', zone: hint.zone, x: arch.x, z: arch.z } : hint;
}

/** Everything the tracked quests still want, in the order of the tracker: every open hint. */
export function trackedPlaces(
  store: Pick<QuestStore, 'catalog' | 'who' | 'tracked' | 'bagCount'>,
  archTo: ArchTo = () => null,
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
      .map((hint) => ({ questId, number: index + 1, nameKey, hint: atArch(hint, archTo) }));
  });
}

/** M4.18: the grounds of the rare hunts nobody tracks; they stay on the maps while the quest runs. */
export function huntPlaces(store: Pick<QuestStore, 'catalog' | 'tracked' | 'hunts'>): QuestPlace[] {
  const { catalog } = store;
  if (!catalog) return [];
  const tracked = store.tracked();
  return (store.hunts?.() ?? [])
    .filter(({ questId }) => !tracked.includes(questId))
    .flatMap(({ questId, objectiveId }) =>
      openHints(catalog, questId, objectiveId, null).map((hint) => ({
        questId,
        number: 0,
        nameKey: questTextKey(questId, 'name'),
        hint,
      })),
    );
}

/** M4.18: areas of the minimap: where the lines of the tracker lead and the ground of every rare hunt. */
export function minimapAreas(
  store: Pick<QuestStore, 'catalog' | 'hunts'>,
  goals: QuestGoals,
): QuestHint[] {
  const shown = [...new Set([goals.first, goals.next])].filter((goal) => goal?.area);
  const { catalog } = store;
  const grounds = (store.hunts?.() ?? [])
    .filter(({ questId }) => !shown.some((goal) => goal?.questId === questId))
    .flatMap(({ questId, objectiveId }) =>
      catalog ? openHints(catalog, questId, objectiveId, null) : [],
    );
  return [...shown.flatMap((goal) => (goal ? [areaOf(goal)] : [])), ...grounds];
}

/** The area of a goal as a hint (one drawing for the minimap and the atlas). */
function areaOf({ x, z, area }: QuestTarget): QuestHint {
  if (area?.shape === 'rect') return { zone: '', ...area };
  return area
    ? { shape: 'circle', zone: '', x, z, radius: area.radius }
    : { shape: 'point', zone: '', x, z };
}

/** M4.18: rare creatures of the own hunts that are here now, by template id. */
export function rareSightings(
  store: Pick<QuestStore, 'hunts'>,
): (QuestHuntView & { at: GroundPoint })[] {
  const seen = new Map<string, QuestHuntView & { at: GroundPoint }>();
  for (const hunt of store.hunts?.() ?? []) {
    if (hunt.at) seen.set(hunt.mobId, { ...hunt, at: hunt.at });
  }
  return [...seen.values()];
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
