/**
 * P4 (docs/milestones/T2.md §4.3, `zone.npcs[].when`): where a person stands may hang on a finished quest of the own character: Kašpar sits at the stone,
 * then nowhere, then beside Alois. Two rows of the guide have one id then, and never more than one of them is there. Everybody who draws, clicks or
 * points at people asks here (`npc-guide.ts`, `NpcFigures`, `QuestWords`), so nobody disagrees; the server decides by the same rule (`isPlacedFor`).
 *
 * One page has one character in the world, so this is one memory of the page. It is kept by the feature `npc`.
 */
import type { NpcGuideEntry } from '@ronnage/content-schema';
import { isPlacedFor } from '@ronnage/shared';

type Row = Pick<NpcGuideEntry, 'id' | 'when'>;

/** `QuestLogStore`; a log that is not open has finished nothing. */
export interface StoryLog {
  isDone(questId: string): boolean;
}

interface Stories {
  readonly log: StoryLog;
  /** Quests some row waits for. */
  readonly quests: readonly string[];
}

let stories: Stories | null = null;
/** D2: a person of the zone who may be on the way with the own character. */
let away: { readonly npcId: string; readonly isAway: () => boolean } | null = null;
/** What was done when somebody asked last, and how often that has changed. */
let known = '';
let version = 0;

const isDone = (questId: string): boolean => stories?.log.isDone(questId) === true;

/** Whether this row of the guide is there for the own character now. */
export function isHere({ id, when }: Row): boolean {
  if (away?.npcId === id && away.isAway()) return false;
  // The guide writes the ids of the quests as plain strings.
  return when === undefined || isPlacedFor({ when } as Parameters<typeof isPlacedFor>[0], isDone);
}

/**
 * Another number than last time = somebody may have come or gone. It looks into the log itself instead of listening to it, so the order in which others
 * hear of a finished quest does not matter.
 */
export function presenceVersion(): number {
  const done = stories?.quests.map((questId) => (isDone(questId) ? '1' : '0')).join('') ?? '';
  const now = away?.isAway() ? `${done}+` : done;
  if (now !== known) {
    known = now;
    version += 1;
  }
  return version;
}

/** From now on this quest log decides, until the returned function is called. */
export function followStories(rows: Iterable<Row>, log: StoryLog): () => void {
  const quests = [...rows].flatMap(({ when }) => when?.quest_done ?? when?.quest_open ?? []);
  const own = { log, quests: [...new Set(quests)] };
  stories = own;
  return () => {
    if (stories === own) stories = null;
  };
}

/** D2 (docs/modules/client-companions.md): while this person goes along it is not at home, until the returned function is called. */
export function followCompanion(npcId: string, isAway: () => boolean): () => void {
  const own = { npcId, isAway };
  away = own;
  return () => {
    if (away === own) away = null;
  };
}
