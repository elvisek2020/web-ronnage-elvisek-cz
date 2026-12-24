/** M4.19 (ADR 0065, docs/milestones/M4.19.md §7): contracts of „Síň slávy“. */

/** One character that takes part, as the query returns it. */
export interface FameCharacter {
  readonly characterId: string;
  readonly accountId: string;
  readonly name: string;
  readonly classId: string;
  readonly level: number;
  /** XP inside the level. */
  readonly xp: number;
  readonly quests: number;
  readonly discoveries: number;
}

/**
 * Drizzle: `createHallOfFameRepository(db)` (persistence/hall-of-fame.ts), memory:
 * `createMemoryHallOfFameRepository(rows)`.
 */
export interface HallOfFameRepository {
  /**
   * ONE query: living characters of accounts with `kind` player and no ban in force at `now`, highest
   * level and XP first, at most `limit`. `quests` counts `character_quest_done` with an empty period
   * (finished quests, no daily contracts), `discoveries` counts `character_discovery`.
   */
  characters(limit: number, now: Date): Promise<FameCharacter[]>;
}
