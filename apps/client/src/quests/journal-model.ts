/**
 * M6.1 (docs/milestones/M6-UI.md §10, M6.1.md §9.4): what the window „Úkoly“ lists: the chapters of the
 * story, the rows of its four tabs and the page of the picked row. Pure; words come from `QuestWords`.
 */
import { chapterNameKey, type QuestCatalog, type WorldGuideArea } from '@ronnage/content-schema';
import {
  areaAt,
  contractAvailability,
  contractsOfDay,
  mainQuests,
  nextMainQuest,
  questAvailability,
  runningMark,
  type QuestMarkKind,
  type QuestWho,
} from '@ronnage/shared';
import type { Translate } from '../i18n/translator';
import type { GroundPoint } from '../npc/contracts';
import type { QuestLogStore } from './quest-store';

export const JOURNAL_TABS = ['main', 'side', 'contracts', 'done'] as const;
export type JournalTab = (typeof JOURNAL_TABS)[number];

/** `offer` = can be taken from its giver, `next` = waits for a level or another quest. */
export type JournalState = 'ready' | 'active' | 'offer' | 'next' | 'done';

export interface JournalRow {
  questId: string;
  state: JournalState;
  mark: QuestMarkKind;
  name: string;
  note: string;
  tracked: boolean;
  /** False = it can only be seen in the list. */
  usable: boolean;
  /** Share of the goal in the note that is done (thin bar), absent = nothing to count. */
  share?: number;
  /** Who gives it: the row says how far that is. */
  giver?: string;
}

export interface ChapterView {
  id: string;
  /** 1 … n. */
  number: number;
  name: string;
  /** `open` = an earlier chapter with something left (the story was joined later). */
  state: 'done' | 'now' | 'open' | 'later';
  /** Level of its first quest. */
  level: number;
  done: number;
  total: number;
}

type Source = Pick<
  QuestLogStore,
  | 'catalog'
  | 'who'
  | 'words'
  | 'goals'
  | 'isReady'
  | 'task'
  | 'tracked'
  | 'progress'
  | 'targetOf'
  | 'classId'
>;

const ownQuests = (catalog: QuestCatalog, who: QuestWho) =>
  mainQuests(catalog).filter(
    (quest) => !quest.classes || quest.classes.some((id) => id === who.classId),
  );

/** The chapters in their order, one leaf of the twig each. */
export function chaptersOf(store: Source, t: Translate): ChapterView[] {
  const who = store.who();
  const { catalog } = store;
  if (!catalog || !who) return [];
  const quests = ownQuests(catalog, who);
  const chapters = [...catalog.chapters].sort((a, b) => a.order - b.order);
  const now = chapters.findIndex(({ id }) => id === nextMainQuest(catalog, who)?.chapter);
  return chapters.map(({ id }, index) => {
    const own = quests.filter((quest) => quest.chapter === id);
    const done = own.filter((quest) => who.done.has(quest.id)).length;
    return {
      id,
      number: index + 1,
      name: t(chapterNameKey(id)),
      state:
        own.length > 0 && done === own.length
          ? 'done'
          : index === now
            ? 'now'
            : index < now
              ? 'open'
              : 'later',
      level: Math.min(...own.map((quest) => quest.min_level)),
      done,
      total: own.length,
    };
  });
}

/** The first goal that is still open: „Poraz: Šedý vlk 4/6“, and how much of it is done. */
export function goalNote(
  store: Pick<Source, 'goals'>,
  questId: string,
  t: Translate,
): { note: string; share?: number } {
  const goal = store.goals(questId, false).find(({ done }) => !done);
  if (!goal) return { note: '' };
  const { text: name, have, need } = goal;
  return need > 1
    ? { note: t('ui.quests.progress', { name, have, need }), share: have / need }
    : { note: name };
}

function runningRow(store: Source, questId: string, t: Translate): JournalRow | null {
  const task = store.task(questId);
  if (!task) return null;
  const ready = store.isReady(questId);
  return {
    questId,
    state: ready ? 'ready' : 'active',
    mark: runningMark(task.kind, ready),
    name: store.words.name(questId),
    ...(ready ? { note: store.words.goTo(task) } : goalNote(store, questId, t)),
    tracked: store.tracked().includes(questId),
    usable: true,
  };
}

/** Ready ones first, otherwise the order of acceptance. */
const readyFirst = (rows: readonly JournalRow[]): JournalRow[] => [
  ...rows.filter((row) => row.state === 'ready'),
  ...rows.filter((row) => row.state !== 'ready'),
];

function running(store: Source, kind: 'side' | 'contract', t: Translate): JournalRow[] {
  const ids = [...(store.who()?.active.keys() ?? [])];
  return readyFirst(
    ids
      .filter((id) => store.task(id)?.kind === kind)
      .flatMap((id) => runningRow(store, id, t) ?? []),
  );
}

const still = { tracked: false } as const;

/** The quests of one chapter in the order of the story. */
export function storyRows(store: Source, chapterId: string | null, t: Translate): JournalRow[] {
  const who = store.who();
  const { catalog, words } = store;
  if (!catalog || !who) return [];
  return ownQuests(catalog, who)
    .filter((quest) => quest.chapter === chapterId)
    .flatMap((quest): JournalRow[] => {
      const common = { ...still, questId: quest.id, name: words.name(quest.id) };
      switch (questAvailability(quest, who, catalog.rules)) {
        case 'active':
          return [runningRow(store, quest.id, t) ?? []].flat();
        case 'done':
          return [
            {
              ...common,
              state: 'done',
              mark: 'done',
              note: t('ui.quests.state.done'),
              usable: true,
            },
          ];
        case 'available':
          return [
            {
              ...common,
              state: 'offer',
              mark: 'main',
              note: t('ui.quests.take_from', { npc: words.person(quest.giver) }),
              giver: quest.giver,
              usable: true,
            },
          ];
        case 'soon':
        case 'locked': {
          const waits = quest.requires?.quests.some((id) => !who.done.has(id)) === true;
          return [
            {
              ...common,
              state: 'next',
              mark: 'soon',
              note: waits
                ? t('ui.quests.state.next')
                : t('ui.quests.from_level', { level: quest.min_level }),
              usable: false,
            },
          ];
        }
      }
    });
}

export interface SideFilter {
  /** Biome the character stands in, null = off. */
  region: string | null;
  ready: boolean;
}

/** The biome of a point: towns and landmarks inside it do not count. */
export function regionOf(areas: readonly WorldGuideArea[], at: GroundPoint): string | null {
  return (
    areaAt(
      areas.filter(({ kind }) => kind === 'wild'),
      at.x,
      at.z,
    )?.id ?? null
  );
}

export function sideRows(
  store: Source,
  filter: SideFilter,
  areas: readonly WorldGuideArea[],
  from: GroundPoint | null,
  t: Translate,
): JournalRow[] {
  return running(store, 'side', t).filter((row) => {
    if (filter.ready && row.state !== 'ready') return false;
    if (filter.region === null || !from) return true;
    const target = store.targetOf(row.questId, from);
    return target !== null && regionOf(areas, target) === filter.region;
  });
}

/** Running contracts, then today's offer of every board the level allows. */
export function contractRows(store: Source, t: Translate): JournalRow[] {
  const who = store.who();
  const { catalog, words } = store;
  if (!catalog || !who) return [];
  const offers = catalog.boards.flatMap((board) =>
    contractsOfDay(board, who.day).flatMap((contract): JournalRow[] => {
      const state = contractAvailability(board, contract, who, catalog.rules);
      if (state !== 'available' && state !== 'limit' && state !== 'done') return [];
      const done = state === 'done';
      return [
        {
          ...still,
          questId: contract.id,
          state: done ? 'done' : 'offer',
          mark: done ? 'done' : 'daily',
          name: words.name(contract.id),
          note: done ? t('ui.quests.state.done') : words.personAtPlace(board.npc),
          ...(done ? {} : { giver: board.npc }),
          usable: state === 'available',
        },
      ];
    }),
  );
  const order = (row: JournalRow) => (row.state === 'done' ? 1 : 0);
  return [...running(store, 'contract', t), ...offers.sort((a, b) => order(a) - order(b))];
}

/**
 * How many contracts the character can still take today: the daily limit never promises more than the
 * boards of its level still offer.
 */
export function contractsLeft(store: Source): number {
  const who = store.who();
  const { catalog } = store;
  if (!catalog || !who) return 0;
  const free = catalog.boards
    .flatMap((board) =>
      contractsOfDay(board, who.day).map((contract) =>
        contractAvailability(board, contract, who, catalog.rules),
      ),
    )
    .filter((state) => state === 'available').length;
  return Math.max(0, Math.min(catalog.rules.daily.max_per_day - who.acceptedToday, free));
}

/** Finished quests, the newest first. */
export function doneRows(store: Source): JournalRow[] {
  return [...(store.who()?.done ?? [])].reverse().flatMap((questId): JournalRow[] => {
    const task = store.task(questId);
    if (!task) return [];
    return [
      {
        ...still,
        questId,
        state: 'done',
        mark: 'done',
        name: store.words.name(questId),
        note: store.words.person(task.turnIn),
        usable: true,
      },
    ];
  });
}

export interface JournalCounts {
  main: number;
  side: number;
  contracts: number;
  done: number;
}

export function countsOf(store: Source): JournalCounts {
  const counts = { main: 0, side: 0, contracts: 0, done: 0 };
  const who = store.who();
  for (const id of who?.active.keys() ?? []) {
    const kind = store.task(id)?.kind;
    if (kind === 'contract') counts.contracts += 1;
    else if (kind !== undefined) counts[kind] += 1;
  }
  for (const id of who?.done ?? []) if (store.task(id)) counts.done += 1;
  return counts;
}

/** Where the story goes on when nothing of it runs. */
export type StoryHint =
  | { kind: 'quest'; questId: string; giver: string; running: boolean }
  | { kind: 'level'; questId: string; level: number }
  | { kind: 'end' };

export function storyHint(store: Source): StoryHint | null {
  const who = store.who();
  const { catalog } = store;
  if (!catalog || !who) return null;
  const quest = nextMainQuest(catalog, who);
  if (!quest) return { kind: 'end' };
  const state = questAvailability(quest, who, catalog.rules);
  if (state === 'active' || state === 'available') {
    return {
      kind: 'quest',
      questId: quest.id,
      giver: quest.giver,
      running: state === 'active',
    };
  }
  return { kind: 'level', questId: quest.id, level: quest.min_level };
}

/** The tracker without a tracked quest: the name of the next step and what to do about it. */
export function storyHintLines(
  hint: Exclude<StoryHint, { kind: 'end' }>,
  store: Source,
  t: Translate,
): { title: string; step: string | null } {
  if (hint.kind === 'level') {
    return { title: t('ui.quests.story_from', { level: hint.level }), step: null };
  }
  const task = store.isReady(hint.questId) ? store.task(hint.questId) : null;
  return {
    title: store.words.name(hint.questId),
    step: task
      ? store.words.goTo(task)
      : hint.running
        ? goalNote(store, hint.questId, t).note
        : store.words.talkTo(hint.giver),
  };
}

/** What a finished chapter opens: the next one, and the level it waits for when that is missing. */
export function chapterAfter(
  store: Source,
  chapterId: string,
  t: Translate,
): { chapter: ChapterView; waits: boolean } | null {
  const chapters = chaptersOf(store, t);
  const chapter = chapters[chapters.findIndex(({ id }) => id === chapterId) + 1];
  const who = store.who();
  return chapter && who ? { chapter, waits: who.level < chapter.level } : null;
}

// --- small map ------------------------------------------------------------------------------------

export interface MapWindow {
  /** Corner and size of the shown part in metres. */
  x: number;
  z: number;
  width: number;
  depth: number;
}

/** Least width shown: the picture has about one pixel per metre. */
const MAP_MIN_M = 240;
/** The own character comes into the picture when it is at most this far from the target. */
const MAP_WITH_SELF_M = 420;

/** The part of the zone around the target, with the own character when it is near. */
export function mapWindow(
  target: { x: number; z: number; radius: number },
  self: GroundPoint | null,
  aspect: number,
  zone: { widthM: number; depthM: number },
): MapWindow {
  const pair = self && Math.hypot(self.x - target.x, self.z - target.z) <= MAP_WITH_SELF_M;
  const other = pair ? self : target;
  const centre = { x: (target.x + other.x) / 2, z: (target.z + other.z) / 2 };
  const spanX = Math.abs(target.x - other.x) + target.radius * 2;
  const spanZ = Math.abs(target.z - other.z) + target.radius * 2;
  // A third of air around what matters.
  const wanted = Math.max(MAP_MIN_M, spanX * 1.34, spanZ * 1.34 * aspect);
  const width = Math.min(wanted, zone.widthM, zone.depthM * aspect);
  const depth = width / aspect;
  const inside = (value: number, max: number) => Math.min(Math.max(0, value), Math.max(0, max));
  return {
    x: inside(centre.x - width / 2, zone.widthM - width),
    z: inside(centre.z - depth / 2, zone.depthM - depth),
    width,
    depth,
  };
}
