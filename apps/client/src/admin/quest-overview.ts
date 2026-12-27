/**
 * The tab „Úkoly“ of „Správa hry“ (docs/modules/client-admin.md): every quest and contract of the client's own catalog, put into groups, with the state
 * for the own character. Pure and read only: the same functions of `@ronnage/shared` answer here as in the window „Úkoly“ and on the server.
 */
import {
  chapterNameKey,
  type Quest,
  type QuestBoard,
  type QuestCatalog,
  type QuestRewards,
} from '@ronnage/content-schema';
import {
  contractAvailability,
  contractsOfDay,
  isReady,
  mainQuests,
  objectiveState,
  questAvailability,
  questTaskOf,
  requirementsMet,
  type QuestTask,
  type QuestWho,
} from '@ronnage/shared';
import type { Translate } from '../i18n/translator';
import { regionOf } from '../quests/journal-model';
import type { OwnQuestLog } from '../quests/own-log';
import type { QuestWords } from '../quests/quest-text';
import { searchKey } from './admin-model';

/**
 * Every quest stands in exactly one group. `side` = a level alone opens it, `opened` = a side quest that waits for another quest or belongs to one
 * class.
 */
export const OVERVIEW_GROUPS = ['main', 'side', 'opened', 'contracts'] as const;
export type OverviewGroup = (typeof OVERVIEW_GROUPS)[number];

export interface NamedQuest {
  readonly id: string;
  readonly name: string;
}

export interface OverviewEntry extends NamedQuest {
  readonly group: OverviewGroup;
  readonly task: QuestTask;
  readonly level: number;
  /** „Kovář Radim, Lipovec“. */
  readonly giver: string;
  /** Set when somebody else than the giver takes it. */
  readonly turnIn: string | null;
  readonly summary: string;
  /** Quests that have to be done before. */
  readonly after: readonly NamedQuest[];
  /** This level opens it without them, null = nothing does. */
  readonly orLevel: number | null;
  /** Names of the classes it is for, empty = everybody. */
  readonly classes: readonly string[];
  /** Quests that wait for this one. */
  readonly follows: readonly NamedQuest[];
  readonly searchKey: string;
}

/** A chapter, a region, a quest that opens others, a board. */
export interface OverviewSection {
  readonly id: string;
  readonly group: OverviewGroup;
  readonly title: string;
  /** What holds for all of it. */
  readonly note: string | null;
  readonly entries: readonly OverviewEntry[];
}

type Words = Pick<
  QuestWords,
  'name' | 'text' | 'personAtPlace' | 'objective' | 'item' | 'walks' | 'whereIs' | 'area' | 'areas'
>;

/** Things of a reward: those that come in any case and those to pick one from, of all classes. */
const thingsOf = ({ items = [], choice = [] }: QuestRewards): string[] => [
  ...items.map(({ item }) => item),
  ...choice,
];

const byLevel = (entries: readonly OverviewEntry[]) =>
  [...entries].sort((a, b) => a.level - b.level);

/**
 * What opens a side quest in the end: the nearest quest of the story behind it, else the first of its row (the eight lights of Háta follow each other,
 * all of them come after one part of the story).
 */
function openedBy(quest: Quest, quests: ReadonlyMap<string, Quest>): Quest | null {
  const seen = new Set([quest.id]);
  let at: Quest | undefined = quest;
  let opener: Quest | null = null;
  while ((at = quests.get(at.requires?.quests[0] ?? '')) && !seen.has(at.id)) {
    seen.add(at.id);
    opener = at;
    if (at.category === 'main') break;
  }
  return opener;
}

/** All sections in the order on screen; none is empty. */
export function overviewOf(catalog: QuestCatalog, words: Words, t: Translate): OverviewSection[] {
  const quests = new Map(catalog.quests.map((quest) => [quest.id as string, quest]));
  const named = (id: string): NamedQuest => ({ id, name: words.name(id) });

  const entryOf = (id: string, group: OverviewGroup): OverviewEntry[] => {
    const task = questTaskOf(catalog, id);
    if (!task) return [];
    const { quest, rewards } = task;
    const { name } = named(id);
    const giver = words.personAtPlace(task.giver);
    const turnIn = task.turnIn === task.giver ? null : words.personAtPlace(task.turnIn);
    const goals = task.stages.flat().map((objective) => words.objective(id, objective));
    return [
      {
        id,
        name,
        group,
        task,
        level: task.minLevel,
        giver,
        turnIn,
        summary: words.text(id, 'summary'),
        after: (quest?.requires?.quests ?? []).map(named),
        orLevel: quest?.requires?.or_level ?? null,
        classes: (quest?.classes ?? []).map((classId) => t(`${classId}.name`)),
        follows: catalog.quests
          .filter(({ requires }) => requires?.quests.some((one) => one === id) === true)
          .map((one) => named(one.id)),
        searchKey: searchKey(
          [
            name,
            id,
            giver,
            turnIn ?? '',
            ...goals,
            ...thingsOf(rewards).map((item) => words.item(item)),
          ].join('\n'),
        ),
      },
    ];
  };
  /** Sections in the order their first quest comes. */
  const sectionsOf = (
    group: OverviewGroup,
    parts: readonly { id: string; key: string; title: () => string }[],
  ): OverviewSection[] => {
    const found = new Map<string, { title: string; entries: OverviewEntry[] }>();
    for (const { id, key, title } of parts) {
      const section = found.get(key) ?? { title: title(), entries: [] };
      found.set(key, section);
      section.entries.push(...entryOf(id, group));
    }
    return [...found].map(([key, { title, entries }]) => ({
      id: `${group}:${key}`,
      group,
      title,
      note: null,
      entries: group === 'main' ? entries : byLevel(entries),
    }));
  };

  const chapters = new Map(catalog.chapters.map(({ id, order }) => [id, order]));
  const main = mainQuests(catalog).map(({ id, chapter = '' }) => ({
    id,
    key: chapter,
    title: () =>
      t('ui.admin.quests.chapter', {
        n: chapters.get(chapter) ?? 0,
        name: t(chapterNameKey(chapter)),
      }),
  }));

  const sides = catalog.quests.filter(({ category }) => category === 'side');
  const isOpened = ({ classes, requires }: Quest) => Boolean(classes ?? requires);
  const regions = sides
    .filter((quest) => !isOpened(quest))
    .map(({ id, giver }) => {
      const at = words.walks(giver) ? null : words.whereIs(giver);
      const region = at && regionOf(words.areas(), at);
      return {
        id,
        key: region ?? '',
        title: () => (region ? words.area(region) : t('ui.admin.quests.on_the_road')),
      };
    });
  const opened = sides.filter(isOpened).map((quest) => {
    const opener = openedBy(quest, quests);
    return {
      id: quest.id,
      key: opener?.id ?? '',
      title: () =>
        opener
          ? t('ui.admin.quests.after', { name: words.name(opener.id) })
          : t('ui.admin.quests.one_class'),
    };
  });
  const lowest = ({ entries }: OverviewSection) => entries[0]?.level ?? 0;
  const lowestFirst = (sections: OverviewSection[]) =>
    sections.sort(
      (a, b) =>
        // Who is on the road belongs nowhere.
        Number(a.id === 'side:') - Number(b.id === 'side:') || lowest(a) - lowest(b),
    );

  const boards = catalog.boards.map((board): OverviewSection => ({
    id: `contracts:${board.id}`,
    group: 'contracts',
    title: words.personAtPlace(board.npc),
    note: t('ui.admin.quests.board', { count: board.per_day, level: board.max_level }),
    entries: byLevel(board.contracts.flatMap(({ id }) => entryOf(id, 'contracts'))),
  }));
  return [
    ...sectionsOf('main', main),
    ...lowestFirst(sectionsOf('side', regions)),
    ...lowestFirst(sectionsOf('opened', opened)),
    ...lowestFirst(boards),
  ].filter(({ entries }) => entries.length > 0);
}

// --- filter ---------------------------------------------------------------------------------------

export interface LevelBand {
  readonly from: number;
  readonly to: number;
}
const BAND_LEVELS = 5;

/** „1–5“, „6–10“ … up to the highest level some quest asks for. */
export function levelBands(sections: readonly OverviewSection[]): LevelBand[] {
  const highest = Math.max(0, ...sections.flatMap(({ entries }) => entries.map((e) => e.level)));
  return Array.from({ length: Math.ceil(highest / BAND_LEVELS) }, (_, index) => ({
    from: index * BAND_LEVELS + 1,
    to: (index + 1) * BAND_LEVELS,
  }));
}

export interface OverviewFilter {
  readonly group: OverviewGroup | 'all';
  readonly band: LevelBand | null;
  readonly query: string;
}
export const EVERYTHING: OverviewFilter = { group: 'all', band: null, query: '' };

export interface OverviewView {
  /** In the order on screen. */
  readonly ids: readonly string[];
  /** What search and level leave in each group, whichever is chosen. */
  readonly counts: Readonly<Record<OverviewGroup | 'all', number>>;
}

/** Every word of the search has to be somewhere in the quest: its name, id, people, goals or rewards. */
export function filterOverview(
  sections: readonly OverviewSection[],
  { group, band, query }: OverviewFilter,
): OverviewView {
  const wanted = searchKey(query).split(/\s+/u);
  const counts = { all: 0, main: 0, side: 0, opened: 0, contracts: 0 };
  const ids: string[] = [];
  for (const entry of sections.flatMap(({ entries }) => entries)) {
    if (band && (entry.level < band.from || entry.level > band.to)) continue;
    if (!wanted.every((word) => entry.searchKey.includes(word))) continue;
    counts.all += 1;
    counts[entry.group] += 1;
    if (group === 'all' || group === entry.group) ids.push(entry.id);
  }
  return { ids, counts };
}

/** The row a key moves to, null = the key does nothing here. */
export function rowAfterKey(
  ids: readonly string[],
  from: string | null,
  key: string,
): string | null {
  const last = ids.length - 1;
  const at = from === null ? -1 : ids.indexOf(from);
  const steps: Record<string, number> = {
    ArrowDown: at + 1,
    ArrowUp: at - 1,
    PageDown: at + PAGE_ROWS,
    PageUp: at - PAGE_ROWS,
    Home: 0,
    End: last,
  };
  const to = Object.hasOwn(steps, key) ? steps[key] : undefined;
  return to === undefined ? null : (ids[Math.min(last, Math.max(0, to))] ?? null);
}
const PAGE_ROWS = 6;

// --- state for the own character --------------------------------------------------------------------

/**
 * `open` = can be taken now, `closed` = not yet, `over` = not any more, `other_class` = never by this character, `unknown` = the own log
 * is not open.
 */
export type OverviewState =
  'done' | 'ready' | 'active' | 'open' | 'closed' | 'over' | 'other_class' | 'unknown';

/** Why it cannot be taken. */
export type ClosedReason =
  | { readonly kind: 'class' }
  | {
      readonly kind: 'quests';
      readonly quests: readonly NamedQuest[];
      readonly orLevel: number | null;
    }
  | { readonly kind: 'level'; readonly level: number }
  | { readonly kind: 'too_high'; readonly level: number }
  | { readonly kind: 'not_today' }
  | { readonly kind: 'limit'; readonly count: number };

export interface StateView {
  readonly state: OverviewState;
  readonly reasons: readonly ClosedReason[];
}
const plain = (state: OverviewState): StateView => ({ state, reasons: [] });

export function overviewState(
  { after, orLevel, task }: OverviewEntry,
  catalog: QuestCatalog,
  log: Pick<OwnQuestLog, 'who' | 'bagCount'>,
): StateView {
  const who = log.who();
  if (!who) return plain('unknown');
  const progress = who.active.get(task.id);
  if (progress) return plain(isReady(task, progress, log.bagCount) ? 'ready' : 'active');
  const { board, quest } = task;
  if (board) return contractState(task, board, catalog, who);
  if (!quest) return plain('unknown');
  const state = questAvailability(quest, who, catalog.rules);
  if (state === 'done') return plain('done');
  if (state === 'available') return plain('open');
  // Neither a level nor another quest would open it, so nothing else is said.
  if (quest.classes && !quest.classes.some((id) => id === who.classId))
    return { state: 'other_class', reasons: [{ kind: 'class' }] };
  const reasons: ClosedReason[] = [];
  if (!requirementsMet(quest, who))
    reasons.push({ kind: 'quests', quests: after.filter(({ id }) => !who.done.has(id)), orLevel });
  if (who.level < quest.min_level) reasons.push({ kind: 'level', level: quest.min_level });
  return { state: 'closed', reasons };
}

function contractState(
  { id }: QuestTask,
  board: QuestBoard,
  { rules }: QuestCatalog,
  who: QuestWho,
): StateView {
  const contract = board.contracts.find((one) => one.id === id);
  if (!contract || who.day === '') return plain('unknown');
  const closed = (reason: ClosedReason): StateView => ({ state: 'closed', reasons: [reason] });
  const state = contractAvailability(board, contract, who, rules);
  if (state === 'done') return plain('done');
  if (state === 'locked') return closed({ kind: 'level', level: contract.min_level });
  if (state === 'too_high')
    return { ...closed({ kind: 'too_high', level: board.max_level }), state: 'over' };
  if (!contractsOfDay(board, who.day).includes(contract)) return closed({ kind: 'not_today' });
  return state === 'limit'
    ? closed({ kind: 'limit', count: rules.daily.max_per_day })
    : plain('open');
}

export interface OverviewGoal {
  readonly text: string;
  readonly need: number;
  /** Pieces done, null = the quest does not run. */
  readonly have: number | null;
}

/** The goals step by step, with the progress of a running quest. */
export function overviewGoals(
  { task }: OverviewEntry,
  words: Pick<QuestWords, 'objective'>,
  log: Pick<OwnQuestLog, 'who' | 'bagCount'>,
): OverviewGoal[][] {
  const progress = log.who()?.active.get(task.id);
  return task.stages.map((objectives, stage) =>
    objectives.map((objective) => {
      const { have, need } = objectiveState(objective, progress ?? { counts: {} }, log.bagCount);
      return {
        text: words.objective(task.id, objective),
        need,
        // The bag says nothing about a step that is over or has not come.
        have: !progress ? null : stage < progress.stage ? need : stage > progress.stage ? 0 : have,
      };
    }),
  );
}
