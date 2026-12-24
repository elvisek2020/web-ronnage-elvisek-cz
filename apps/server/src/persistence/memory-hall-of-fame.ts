import type { FameCharacter, HallOfFameRepository } from '../fame/types';

/** In-memory HallOfFameRepository for tests: the rows it was given, sorted like the query (M4.19). */
export function createMemoryHallOfFameRepository(
  rows: readonly FameCharacter[] = [],
): HallOfFameRepository {
  return {
    characters: (limit) =>
      Promise.resolve([...rows].sort((a, b) => b.level - a.level || b.xp - a.xp).slice(0, limit)),
  };
}
