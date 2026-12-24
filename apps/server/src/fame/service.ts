/**
 * M4.19 (ADR 0065, docs/milestones/M4.19.md §7): the boards of „Síň slávy“. One query at most every
 * `cacheS`, shared by everybody (single flight); order and ranks are computed here. A failed refresh serves
 * the old numbers and asks the database again after `RETRY_MS`.
 */
import {
  HALL_OF_FAME_LIMITS,
  type HallOfFameBoard,
  type HallOfFameResponse,
  type HallOfFameRow,
} from '@ronnage/protocol';
import type { Logger } from '../logger';
import type { FameCharacter, HallOfFameRepository } from './types';

/** Most characters one snapshot reads. */
export const FAME_MAX_CHARACTERS = 20_000;
const RETRY_MS = 10_000;

export interface HallOfFameServiceDeps {
  readonly repository: HallOfFameRepository;
  /** `balance.progression.xp_to_next`. */
  readonly xpToNext: readonly number[];
  readonly now: () => number;
  readonly logger: Logger;
}

export interface HallOfFameService {
  /** Rejects only when the database never answered. */
  read(accountId: string, characterId: string | null): Promise<HallOfFameResponse>;
}

/** Whole percents of the way to the next level: 0–99, 100 on the highest level. */
export function xpPercent(level: number, xp: number, xpToNext: readonly number[]): number {
  const needed = xpToNext[level - 1];
  if (needed === undefined) return 100;
  return Math.max(0, Math.min(99, Math.floor((xp / needed) * 100)));
}

type Ranked = Pick<HallOfFameResponse, 'boards'> & {
  /** Rank per board of every character that takes part in it. */
  readonly ranks: Readonly<Record<HallOfFameBoard, ReadonlyMap<string, number>>>;
};

/** Best first; characters with the same result share a rank (1, 2, 2, 4). */
function board(
  characters: readonly FameCharacter[],
  compare: (a: FameCharacter, b: FameCharacter) => number,
  tieBreak: (a: FameCharacter, b: FameCharacter) => number,
  toRow: (character: FameCharacter, rank: number) => HallOfFameRow,
): { rows: HallOfFameRow[]; ranks: Map<string, number> } {
  const sorted = [...characters].sort((a, b) => compare(a, b) || tieBreak(a, b));
  const ranks = new Map<string, number>();
  let previous: FameCharacter | null = null;
  let rank = 0;
  sorted.forEach((character, index) => {
    if (previous === null || compare(previous, character) !== 0) rank = index + 1;
    previous = character;
    ranks.set(character.characterId, rank);
  });
  const rows = sorted
    .slice(0, HALL_OF_FAME_LIMITS.top)
    .map((character) => toRow(character, ranks.get(character.characterId) ?? 1));
  return { rows, ranks };
}

/** The three boards of one reading. */
export function rankCharacters(
  characters: readonly FameCharacter[],
  toRow: (character: FameCharacter, rank: number) => HallOfFameRow,
): Ranked {
  const byLevel = (a: FameCharacter, b: FameCharacter) => b.level - a.level || b.xp - a.xp;
  // Not the locale of the machine: the order must not differ between two servers.
  const byName = (a: FameCharacter, b: FameCharacter) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  const further = (a: FameCharacter, b: FameCharacter) => byLevel(a, b) || byName(a, b);
  const counted = (field: 'quests' | 'discoveries') =>
    board(
      characters.filter((character) => character[field] > 0),
      (a, b) => b[field] - a[field],
      further,
      toRow,
    );
  const level = board(characters, byLevel, byName, toRow);
  const quests = counted('quests');
  const discoveries = counted('discoveries');
  return {
    boards: { level: level.rows, quests: quests.rows, discoveries: discoveries.rows },
    ranks: { level: level.ranks, quests: quests.ranks, discoveries: discoveries.ranks },
  };
}

interface Snapshot extends Ranked {
  readonly atMs: number;
  readonly characters: ReadonlyMap<string, FameCharacter>;
}

export function createHallOfFameService(deps: HallOfFameServiceDeps): HallOfFameService {
  const { repository, xpToNext, now, logger } = deps;
  let snapshot: Snapshot | null = null;
  let failure: { atMs: number; error: unknown } | null = null;
  let flight: Promise<void> | null = null;

  const toRow = (character: FameCharacter, rank: number): HallOfFameRow => ({
    rank,
    name: character.name,
    classId: character.classId,
    level: character.level,
    xpPct: xpPercent(character.level, character.xp, xpToNext),
    quests: character.quests,
    discoveries: character.discoveries,
  });

  async function refresh(): Promise<void> {
    const atMs = now();
    try {
      const characters = await repository.characters(FAME_MAX_CHARACTERS, new Date(atMs));
      snapshot = {
        atMs,
        ...rankCharacters(characters, toRow),
        characters: new Map(characters.map((character) => [character.characterId, character])),
      };
      failure = null;
    } catch (error) {
      failure = { atMs: now(), error };
      logger.error({ err: error }, 'hall of fame: reading failed');
    }
  }

  async function current(): Promise<Snapshot> {
    const fresh = snapshot && now() - snapshot.atMs < HALL_OF_FAME_LIMITS.cacheS * 1000;
    const waiting = failure && now() - failure.atMs < RETRY_MS;
    if (!fresh && !waiting) {
      flight ??= refresh().finally(() => {
        flight = null;
      });
      await flight;
    }
    if (snapshot) return snapshot;
    throw new Error('hall of fame is not available', { cause: failure?.error });
  }

  return {
    async read(accountId, characterId) {
      const { atMs, boards, ranks, characters } = await current();
      const mine = characterId === null ? undefined : characters.get(characterId);
      const place = (id: HallOfFameBoard) => {
        const rank = mine && ranks[id].get(mine.characterId);
        return mine && rank !== undefined ? toRow(mine, rank) : null;
      };
      return {
        ageS: Math.max(0, Math.floor((now() - atMs) / 1000)),
        total: characters.size,
        boards,
        own:
          mine?.accountId === accountId
            ? {
                level: place('level'),
                quests: place('quests'),
                discoveries: place('discoveries'),
              }
            : null,
      };
    },
  };
}
