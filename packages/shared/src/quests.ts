/**
 * M6.1 quests (ADR 0051, docs/milestones/M6.1.md §5): what a character can take, what is missing and
 * what stands above a person's head. Pure and shared: the sim decides with these functions, the
 * client draws marks, map, window and dialogue rows with the same ones, so the server never sends a
 * mark. `content` is the bundle part `quests` or the client's `QuestCatalog` (same shapes).
 */
import {
  isContractId,
  questTurnIn,
  type Quest,
  type QuestBoard,
  type QuestContract,
  type QuestObjective,
  type QuestRules,
  type QuestsContent,
} from '@ronnage/content-schema';

/** Progress of one running quest. */
export interface QuestProgress {
  /** Index of the current stage. */
  stage: number;
  /**
   * Objective id → pieces done, 0..need. `talk`, `visit`, `waystone`: 1 = done. `deliver` is never
   * stored, it is read from the bag. Finished stages keep their numbers; absent = 0.
   */
  counts: Readonly<Record<string, number>>;
  /** `use` objectives: indices of the used points of the object (every point counts once). */
  points: Readonly<Record<string, readonly number[]>>;
  /**
   * M4.18 rare hunts (docs/milestones/M4.18.md §4): objective id → ordinary kills on the ground of the wanted mob since it
   * last came for this hunter; absent = none.
   */
  hunt?: Readonly<Record<string, number>>;
  /** Contracts: the day of acceptance, `YYYY-MM-DD`; quests: ''. */
  period: string;
}

/** What is known about one character. */
export interface QuestWho {
  level: number;
  classId: string;
  /** Finished one-time quests. */
  done: ReadonlySet<string>;
  /** Running quests and contracts, ready ones included, in the order of acceptance. */
  active: ReadonlyMap<string, QuestProgress>;
  /** The current contract day `YYYY-MM-DD`; '' = not known yet (no contract is offered). */
  day: string;
  /** Contracts finished that were accepted on `day`. */
  doneToday: ReadonlySet<string>;
  /** Contracts accepted on `day`: running or finished ones, not the abandoned ones. */
  acceptedToday: number;
}

/** Pieces of an item in the bag (`bag:*` places only, never worn ones). */
export type BagCount = (itemId: string) => number;

export type QuestAvailability = 'locked' | 'soon' | 'available' | 'active' | 'done';
export type ContractAvailability =
  'locked' | 'too_high' | 'available' | 'active' | 'done' | 'limit';

/**
 * Marks and signs in all places (M6-UI.md §6); above a head everything but `done`. A running story
 * quest (`main_run`) and a running contract (`daily_run`) keep their sign as an outline; `active` is a
 * running side quest, and a person who only waits.
 */
export type QuestMarkKind =
  'main' | 'main_run' | 'side' | 'daily' | 'daily_run' | 'ready' | 'active' | 'soon' | 'done';

/** The one mark of a running quest: list, tracker, maps, compass and the person it leads to. */
export const runningMark = (kind: QuestTask['kind'], ready: boolean): QuestMarkKind =>
  ready ? 'ready' : kind === 'main' ? 'main_run' : kind === 'contract' ? 'daily_run' : 'active';

export interface QuestNpcMark {
  kind: QuestMarkKind;
  /** Only easy side quests wait here: no mark in the world, in the atlas behind its switch. */
  trivial: boolean;
}

// --- availability ---------------------------------------------------------------------------------

/** Whether `requires` holds: every quest done, or the level that opens the door anyway. */
export function requirementsMet(
  quest: Pick<Quest, 'requires'>,
  who: Pick<QuestWho, 'done' | 'level'>,
): boolean {
  const { requires } = quest;
  if (!requires) return true;
  if (requires.or_level !== undefined && who.level >= requires.or_level) return true;
  return requires.quests.every((id) => who.done.has(id));
}

/** `soon` = ONLY the level is missing, by at most `soon_levels`. */
export function questAvailability(
  quest: Quest,
  who: QuestWho,
  rules: Pick<QuestRules, 'soon_levels'>,
): QuestAvailability {
  if (who.active.has(quest.id)) return 'active';
  if (who.done.has(quest.id)) return 'done';
  if (quest.classes && !quest.classes.some((id) => id === who.classId)) return 'locked';
  if (!requirementsMet(quest, who)) return 'locked';
  if (who.level >= quest.min_level) return 'available';
  return quest.min_level - who.level <= rules.soon_levels ? 'soon' : 'locked';
}

/** FNV-1a over the UTF-16 code units of an ASCII text, unsigned 32 bit. */
export function fnv1a32(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  }
  return hash >>> 0;
}

/** The contracts a board offers on a day, the same for everybody; none without a day. */
export function contractsOfDay(board: QuestBoard, day: string): QuestContract[] {
  if (day === '') return [];
  return board.contracts
    .map((contract) => ({ contract, key: fnv1a32(`${day}|${board.id}|${contract.id}`) }))
    .sort((a, b) => a.key - b.key || (a.contract.id < b.contract.id ? -1 : 1))
    .slice(0, board.per_day)
    .map(({ contract }) => contract);
}

/**
 * State of a contract for a character. Says nothing about today's offer: ask `contractsOfDay` first
 * (a contract taken yesterday stays `active`).
 */
export function contractAvailability(
  board: Pick<QuestBoard, 'max_level'>,
  contract: Pick<QuestContract, 'id' | 'min_level'>,
  who: QuestWho,
  rules: Pick<QuestRules, 'daily'>,
): ContractAvailability {
  if (who.active.has(contract.id)) return 'active';
  if (who.doneToday.has(contract.id)) return 'done';
  if (who.level < contract.min_level) return 'locked';
  if (who.level > board.max_level) return 'too_high';
  return who.acceptedToday >= rules.daily.max_per_day ? 'limit' : 'available';
}

/** `QuestWho.acceptedToday` from the rest: running and finished contracts accepted on `day`. */
export function acceptedTodayOf(who: Pick<QuestWho, 'active' | 'day' | 'doneToday'>): number {
  if (who.day === '') return 0;
  let accepted = who.doneToday.size;
  for (const [id, { period }] of who.active) {
    if (isContractId(id) && period === who.day) accepted++;
  }
  return accepted;
}

// --- one view of quests and contracts --------------------------------------------------------------

/** What a quest and a contract have in common (`questTaskOf`). */
export interface QuestTask {
  id: string;
  kind: 'main' | 'side' | 'contract';
  minLevel: number;
  giver: string;
  turnIn: string;
  /** Objectives per stage; a contract has one stage with one objective. */
  stages: readonly (readonly QuestObjective[])[];
  rewards: Quest['rewards'];
  /** Set for a contract. */
  board: QuestBoard | null;
  quest: Quest | null;
}

/** The quest or contract with this id, null for an unknown one. */
export function questTaskOf(
  content: Pick<QuestsContent, 'quests' | 'boards'>,
  id: string,
): QuestTask | null {
  if (!isContractId(id)) {
    const quest = content.quests.find((entry) => entry.id === id);
    if (!quest) return null;
    return {
      id,
      kind: quest.category,
      minLevel: quest.min_level,
      giver: quest.giver,
      turnIn: questTurnIn(quest),
      stages: quest.stages.map((stage) => stage.objectives),
      rewards: quest.rewards,
      board: null,
      quest,
    };
  }
  for (const board of content.boards) {
    const contract = board.contracts.find((entry) => entry.id === id);
    if (!contract) continue;
    return {
      id,
      kind: 'contract',
      minLevel: contract.min_level,
      giver: board.npc,
      turnIn: board.npc,
      stages: [[contract.objective]],
      rewards: contract.rewards,
      board,
      quest: null,
    };
  }
  return null;
}

// --- progress --------------------------------------------------------------------------------------

/** Pieces an objective needs (1 for `talk`, `visit` and `waystone`). */
export function objectiveNeed(objective: QuestObjective): number {
  return 'count' in objective ? objective.count : 1;
}

/** `have` never exceeds `need`. */
export function objectiveState(
  objective: QuestObjective,
  progress: Pick<QuestProgress, 'counts'>,
  bagCount: BagCount,
): { have: number; need: number; done: boolean } {
  const need = objectiveNeed(objective);
  const raw =
    objective.kind === 'deliver'
      ? bagCount(objective.item)
      : Object.hasOwn(progress.counts, objective.id)
        ? (progress.counts[objective.id] ?? 0)
        : 0;
  const have = Math.min(need, Math.max(0, raw));
  return { have, need, done: have >= need };
}

/** The last stage is open and every objective of it is done: the quest can be handed in. */
export function isReady(
  task: Pick<QuestTask, 'stages'>,
  progress: QuestProgress,
  bagCount: BagCount,
): boolean {
  if (progress.stage !== task.stages.length - 1) return false;
  return (task.stages[progress.stage] ?? []).every(
    (objective) => objectiveState(objective, progress, bagCount).done,
  );
}

/** The pieces of `choice` the class can wear, in content order (the level does not matter). */
export function rewardChoice(
  rewards: Pick<Quest['rewards'], 'choice'>,
  classId: string,
  items: Readonly<Record<string, { classes?: readonly string[] | null } | undefined>>,
): string[] {
  return (rewards.choice ?? []).filter((id) => {
    const item = Object.hasOwn(items, id) ? items[id] : undefined;
    return item !== undefined && (!item.classes || item.classes.includes(classId));
  });
}

// --- the story and the marks -----------------------------------------------------------------------

type QuestLists = Pick<QuestsContent, 'quests' | 'chapters' | 'rules'>;

/** Main quests in the order of the story: chapter order, then content order. */
export function mainQuests(content: Pick<QuestsContent, 'quests' | 'chapters'>): Quest[] {
  const orders = new Map(content.chapters.map((chapter) => [chapter.id, chapter.order]));
  const orderOf = (quest: Quest) => orders.get(quest.chapter ?? '') ?? Number.MAX_SAFE_INTEGER;
  return content.quests
    .filter((quest) => quest.category === 'main')
    .sort((a, b) => orderOf(a) - orderOf(b));
}

/**
 * The next step of the story: the running main quest, else the available one, both of the highest
 * chapter; else the first one in story order that only waits for a level (`soon`), else the first
 * unfinished one. Null = the story is over (or there is none).
 */
export function nextMainQuest(content: QuestLists, who: QuestWho): Quest | null {
  const states = mainQuests(content)
    .filter((quest) => !quest.classes || quest.classes.some((id) => id === who.classId))
    .map((quest) => ({ quest, state: questAvailability(quest, who, content.rules) }));
  const chapterOf = (wanted: QuestAvailability) => {
    const last = states.findLast(({ state }) => state === wanted)?.quest.chapter;
    return states.find(({ quest, state }) => state === wanted && quest.chapter === last)?.quest;
  };
  return (
    chapterOf('active') ??
    chapterOf('available') ??
    states.find(({ state }) => state === 'soon')?.quest ??
    states.find(({ state }) => state === 'locked')?.quest ??
    null
  );
}

/**
 * What finishing `questId` opened for this character (`who` = AFTER the completion): the first
 * AVAILABLE quest that requires it, main before side; null for contracts and when none is.
 */
export function followUpOf(content: QuestLists, questId: string, who: QuestWho): Quest | null {
  const opened = content.quests.filter(
    (quest) =>
      quest.requires?.quests.some((id) => id === questId) === true &&
      questAvailability(quest, who, content.rules) === 'available',
  );
  return opened.find((quest) => quest.category === 'main') ?? opened[0] ?? null;
}

/**
 * The mark of a person: the first match of `ready` (a quest can be handed in here, or an open `talk`
 * objective waits here), `main`, `side`, `daily`, `active`, `soon`; null = none. An easy side quest
 * (`trivial_levels`) comes last, so it never hides a mark that shows in the world.
 */
export function npcMark(
  npcId: string,
  content: QuestsContent,
  who: QuestWho,
  bagCount: BagCount,
): QuestNpcMark | null {
  let active = false;
  let talk: QuestMarkKind | null = null;
  for (const [id, progress] of who.active) {
    const task = questTaskOf(content, id);
    if (!task) continue;
    // The ring with the rays is for a hand-in only.
    if (task.turnIn === npcId && isReady(task, progress, bagCount)) {
      return { kind: 'ready', trivial: false };
    }
    const waits = (task.stages[progress.stage] ?? []).some(
      (objective) =>
        objective.kind === 'talk' &&
        objective.npc === npcId &&
        !objectiveState(objective, progress, bagCount).done,
    );
    if (waits) talk ??= runningMark(task.kind, false);
    if (task.turnIn === npcId || task.giver === npcId) active = true;
  }
  if (talk) return { kind: talk, trivial: false };

  const { rules } = content;
  let side = false;
  let trivial = false;
  let soon = false;
  for (const quest of content.quests) {
    if (quest.giver !== npcId) continue;
    const state = questAvailability(quest, who, rules);
    if (state === 'soon') soon = true;
    if (state !== 'available') continue;
    if (quest.category === 'main') return { kind: 'main', trivial: false };
    if (isTrivial(quest, who, rules)) trivial = true;
    else side = true;
  }
  if (side) return { kind: 'side', trivial: false };
  const daily = content.boards.some(
    (board) =>
      board.npc === npcId &&
      contractsOfDay(board, who.day).some(
        (contract) => contractAvailability(board, contract, who, rules) === 'available',
      ),
  );
  if (daily) return { kind: 'daily', trivial: false };
  if (active) return { kind: 'active', trivial: false };
  if (soon) return { kind: 'soon', trivial: false };
  return trivial ? { kind: 'side', trivial: true } : null;
}

/** An easy side quest: more than `trivial_levels` under the character. Main quests never are, nor one that `beckons`. */
export function isTrivial(
  quest: Pick<Quest, 'beckons' | 'category' | 'min_level'>,
  who: Pick<QuestWho, 'level'>,
  rules: Pick<QuestRules, 'trivial_levels'>,
): boolean {
  const { beckons = false, category, min_level } = quest;
  return category === 'side' && !beckons && who.level - min_level > rules.trivial_levels;
}
