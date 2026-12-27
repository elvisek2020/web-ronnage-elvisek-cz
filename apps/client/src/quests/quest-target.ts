/**
 * M6.1 (docs/milestones/M6.1.md §9.1): where a quest goes on, and how far and in which direction that
 * is. Pure. Tracker, window, compass, minimap and atlas all use these functions, so they never
 * disagree. Distances are as the crow flies, to the edge of an area.
 */
import {
  contractGiverOf,
  hintToward,
  type QuestCatalog,
  type QuestHint,
  type QuestObjective,
} from '@ronnage/content-schema';
import {
  isReady,
  objectiveState,
  type BagCount,
  type QuestProgress,
  type QuestTask,
} from '@ronnage/shared';
import type { Translate } from '../i18n/translator';
import type { GroundPoint } from '../npc/contracts';
import type { QuestTarget } from './contracts';
import type { QuestWords } from './quest-text';

const personTarget = (
  questId: string,
  npcId: string,
  goal: string,
  ready: boolean,
  words: QuestWords,
): QuestTarget | null => {
  const at = words.whereIs(npcId);
  const label = words.person(npcId);
  const walker = words.walks(npcId) && { npc: npcId };
  return at && { questId, x: at.x, z: at.z, area: null, label, goal, ready, ...walker };
};

function hintTarget(questId: string, hint: QuestHint, label: string, goal: string): QuestTarget {
  const common = { questId, label, goal, ready: false };
  switch (hint.shape) {
    case 'circle':
      return { ...common, x: hint.x, z: hint.z, area: { shape: 'circle', radius: hint.radius } };
    case 'rect': {
      const { x, z, width, depth } = hint;
      return {
        ...common,
        x: x + width / 2,
        z: z + depth / 2,
        area: { shape: 'rect', x, z, width, depth },
      };
    }
    case 'point': {
      const { x, z, npc } = hint;
      return { ...common, x, z, area: null, ...(npc && { npc }) };
    }
  }
}

/** P3: a hint of a place the sea opens and shuts; `isShut` answers for this moment. */
type TidalHint = QuestHint & { readonly isShut?: boolean };

/** Hints of an objective that are still open (`use`: without the points already used, P3: and without those the sea has left dry). */
export function openHints(
  catalog: Pick<QuestCatalog, 'hints'>,
  questId: string,
  objectiveId: string,
  progress: Pick<QuestProgress, 'points'> | null,
): readonly QuestHint[] {
  const hints = catalog.hints[questId]?.[objectiveId] ?? [];
  const used = progress?.points[objectiveId];
  const isTidal = hints.some((hint: TidalHint) => hint.isShut !== undefined);
  if (!used && !isTidal) return hints;
  return hints.filter(
    (hint: TidalHint, index) => used?.includes(index) !== true && hint.isShut !== true,
  );
}

/**
 * M6.5: the hints of people who walk answer with the place of this moment (`QuestWords.whereIs`), so that tracker, compass and
 * maps need not know that somebody walks. The same catalog when nobody does.
 */
export function withWalkers(
  catalog: QuestCatalog,
  words: Pick<QuestWords, 'whereIs'>,
): QuestCatalog {
  const live = (hint: QuestHint): QuestHint => {
    if (hint.shape !== 'point' || hint.npc === undefined) return hint;
    const { npc, x, z } = hint;
    return {
      ...hint,
      get x() {
        return words.whereIs(npc)?.x ?? x;
      },
      get z() {
        return words.whereIs(npc)?.z ?? z;
      },
    };
  };
  const walks = (hints: readonly QuestHint[]) =>
    hints.some((hint) => hint.shape === 'point' && hint.npc !== undefined);
  if (!Object.values(catalog.hints).some((goals) => Object.values(goals).some(walks)))
    return catalog;
  const hints = Object.fromEntries(
    Object.entries(catalog.hints).map(([questId, goals]) => [
      questId,
      Object.fromEntries(Object.entries(goals).map(([id, own]) => [id, own.map(live)])),
    ]),
  );
  return { ...catalog, hints };
}

/** R2.3: the place of the step that runs now of an event, null = nothing of it goes on. */
export type EventPlaceOf = (
  eventId: string,
) => { readonly x: number; readonly z: number; readonly radius: number } | null;

/**
 * R2.3: a goal that asks for an event points at the step that runs, not at the one where the chain begins. Live like `withWalkers`,
 * so tracker, compass and maps need not know of events. A goal of one certain step keeps its own place. The same catalog when no
 * goal asks for an event.
 */
export function withEvents(catalog: QuestCatalog, placeOf: EventPlaceOf): QuestCatalog {
  const goals = [
    ...catalog.quests.flatMap(({ id, stages }) =>
      stages.flatMap(({ objectives }) => objectives.map((objective) => ({ id, objective }))),
    ),
    ...catalog.boards.flatMap(({ contracts }) =>
      contracts.map(({ id, objective }) => ({ id, objective })),
    ),
  ];
  const hints = { ...catalog.hints };
  let found = false;
  for (const { id, objective } of goals) {
    if (objective.kind !== 'event' || objective.step !== undefined) continue;
    const own = hints[id]?.[objective.id];
    if (!own) continue;
    found = true;
    const { event } = objective;
    const live = own.map((hint): QuestHint => {
      if (hint.shape !== 'circle') return hint;
      const { radius, x, z } = hint;
      return {
        ...hint,
        get x() {
          return placeOf(event)?.x ?? x;
        },
        get z() {
          return placeOf(event)?.z ?? z;
        },
        get radius() {
          return placeOf(event)?.radius ?? radius;
        },
      };
    });
    hints[id] = { ...hints[id], [objective.id]: live };
  }
  return found ? { ...catalog, hints } : catalog;
}

/** P3 (`object.under_water`): whether the tide stands over a point now, by the one rule the server has (`isUnderWater`). */
export type UnderWater = (at: GroundPoint) => boolean;

/** Goals (quest or contract, objective) that ask for a thing the sea opens, with the object. */
export function tidalGoals({
  boards,
  objects,
  quests,
}: Pick<QuestCatalog, 'boards' | 'objects' | 'quests'>) {
  const wet = new Map(objects.filter((one) => one.under_water).map((one) => [one.id, one]));
  if (wet.size === 0) return [];
  const ofQuests = quests.flatMap(({ id, stages }) =>
    stages.flatMap(({ objectives }) => objectives.map((objective) => ({ id, objective }))),
  );
  const ofBoards = boards.flatMap(({ contracts }) =>
    contracts.map(({ id, objective }) => ({ id, objective })),
  );
  return [...ofQuests, ...ofBoards].flatMap(({ id, objective }) => {
    const object = objective.kind === 'use' ? wet.get(objective.object) : undefined;
    return object ? [{ questId: id, objectiveId: objective.id, object }] : [];
  });
}

/** P3: places the sea opens leave the maps, the compass and the tracker while they are dry. Live like `withWalkers`; the same catalog without such a goal. */
export function withTide(catalog: QuestCatalog, isUnder: UnderWater): QuestCatalog {
  const goals = tidalGoals(catalog);
  if (goals.length === 0) return catalog;
  const hints = { ...catalog.hints };
  for (const { questId, objectiveId } of goals) {
    const live = (hints[questId]?.[objectiveId] ?? []).map((hint): TidalHint => {
      if (hint.shape !== 'point') return hint;
      return {
        ...hint,
        get isShut() {
          return !isUnder({ x: hint.x, z: hint.z });
        },
      };
    });
    hints[questId] = { ...hints[questId], [objectiveId]: live };
  }
  return { ...catalog, hints };
}

/** R2.4: what lies beyond an arch is reached through it: the same goal in words, at the place of the arch. */
function throughArch(
  target: QuestTarget | null,
  from: GroundPoint,
  words: Pick<QuestWords, 'archToward'>,
): QuestTarget | null {
  const arch = target && words.archToward(from, target);
  if (!arch) return target;
  const { questId, goal, ready } = target;
  return { questId, goal, ready, ...arch, area: null };
}

/** Target of a running quest: the hand-in person, else the first open objective with a hint; beyond an arch the arch. */
export const targetOfTask = (...asked: Parameters<typeof placeOfTask>): QuestTarget | null =>
  throughArch(placeOfTask(...asked), asked[3], asked[5]);

function placeOfTask(
  task: QuestTask,
  progress: QuestProgress,
  bagCount: BagCount,
  from: GroundPoint,
  catalog: QuestCatalog,
  words: QuestWords,
  /** M4.18: the rare creature an objective waits for, once it is there. */
  sighted: (objectiveId: string) => (GroundPoint & { readonly name: string }) | null = () => null,
): QuestTarget | null {
  if (isReady(task, progress, bagCount)) {
    return personTarget(task.id, task.turnIn, words.goTo(task), true, words);
  }
  for (const objective of task.stages[progress.stage] ?? []) {
    if (objectiveState(objective, progress, bagCount).done) continue;
    const rare = sighted(objective.id);
    if (rare) {
      const { x, z, name: label } = rare;
      const goal = words.objective(task.id, objective);
      return { questId: task.id, x, z, area: null, label, goal, ready: false, rare: true };
    }
    const hint = hintToward(openHints(catalog, task.id, objective.id, progress), from);
    if (!hint) continue;
    const label = labelOf(objective, hint, catalog, words);
    return hintTarget(task.id, hint, label, words.objective(task.id, objective));
  }
  return null;
}

/** Who or what waits there. A thing that only contracts give: the person with the contracts. */
function labelOf(
  objective: QuestObjective,
  hint: QuestHint,
  catalog: Pick<QuestCatalog, 'boards'>,
  words: QuestWords,
): string {
  if (objective.kind === 'talk') return words.person(objective.npc);
  if (objective.kind === 'visit') return words.area(objective.area);
  const giver =
    objective.kind === 'deliver' && hint.shape === 'point'
      ? contractGiverOf(catalog, objective.item)
      : null;
  return giver === null ? words.place(hint) : words.person(giver);
}

/** Target of a quest that does not run yet: its giver. */
export const targetOfGiver = (
  task: QuestTask,
  from: GroundPoint,
  words: QuestWords,
): QuestTarget | null =>
  throughArch(
    personTarget(task.id, task.giver, words.talkTo(task.giver), false, words),
    from,
    words,
  );

/** Metres to the edge of the target, 0 = inside its area. */
export function metresTo(target: Pick<QuestTarget, 'x' | 'z' | 'area'>, from: GroundPoint): number {
  const { area } = target;
  if (area?.shape === 'rect') {
    const dx = Math.max(area.x - from.x, 0, from.x - (area.x + area.width));
    const dz = Math.max(area.z - from.z, 0, from.z - (area.z + area.depth));
    return Math.hypot(dx, dz);
  }
  const metres = Math.hypot(target.x - from.x, target.z - from.z);
  return Math.max(0, metres - (area?.radius ?? 0));
}

/** Direction of a point, clockwise from north (−z) in radians. */
export const bearingTo = (target: GroundPoint, from: GroundPoint): number =>
  Math.atan2(target.x - from.x, from.z - target.z);

const DIRECTIONS = [
  'north',
  'north_east',
  'east',
  'south_east',
  'south',
  'south_west',
  'west',
  'north_west',
] as const;
export type Direction = (typeof DIRECTIONS)[number];

/** One of the eight directions of the wind rose (`ui.quests.dir.*`). */
export function directionTo(target: GroundPoint, from: GroundPoint): Direction {
  const eighth = Math.round(bearingTo(target, from) / (Math.PI / 4));
  return DIRECTIONS[(eighth + 8) % 8] ?? 'north';
}

/** Shown metres: exact near by, in steps of 5 further away, so the number does not flicker. */
export const shownMetres = (metres: number): number =>
  metres < 30 ? Math.round(metres) : Math.round(metres / 5) * 5;

/** This near the goal the character stands there (m): „jsi na místě“, and no map points at it. */
const HERE_M = 3;
export const isHere = (metres: number): boolean => shownMetres(metres) <= HERE_M;

/** „jsi na místě“ or „125 m“: the one wording of a quest distance in tracker, windows and maps. */
export const distanceText = (metres: number, t: Translate): string =>
  isHere(metres) ? t('ui.quests.here') : t('ui.quests.distance', { meters: shownMetres(metres) });
