/**
 * Drizzle implementation of HallOfFameRepository (M4.19, ADR 0065). Semantics are documented on the
 * interface in fame/types.ts.
 */
import { and, asc, count, desc, eq, isNull, lte, ne, or } from 'drizzle-orm';
import type { HallOfFameRepository } from '../fame/types';
import type { Db } from './db';
import { account, character, characterDiscovery, characterQuestDone } from './schema';

export function createHallOfFameRepository(db: Db): HallOfFameRepository {
  return {
    async characters(limit, now) {
      const quests = db
        .select({ characterId: characterQuestDone.characterId, n: count().as('quests_n') })
        .from(characterQuestDone)
        .where(eq(characterQuestDone.period, ''))
        .groupBy(characterQuestDone.characterId)
        .as('quests');
      const discoveries = db
        .select({ characterId: characterDiscovery.characterId, n: count().as('discoveries_n') })
        .from(characterDiscovery)
        // P1: the board counts places; what the ebb leaves is none.
        .where(ne(characterDiscovery.kind, 'find'))
        .groupBy(characterDiscovery.characterId)
        .as('discoveries');
      const rows = await db
        .select({
          characterId: character.id,
          accountId: character.accountId,
          name: character.name,
          classId: character.classId,
          level: character.level,
          xp: character.xp,
          quests: quests.n,
          discoveries: discoveries.n,
        })
        .from(character)
        .innerJoin(account, eq(account.id, character.accountId))
        .leftJoin(quests, eq(quests.characterId, character.id))
        .leftJoin(discoveries, eq(discoveries.characterId, character.id))
        .where(
          and(
            isNull(character.deletedAt),
            eq(account.kind, 'player'),
            or(isNull(account.bannedUntil), lte(account.bannedUntil, now)),
          ),
        )
        .orderBy(desc(character.level), desc(character.xp), asc(character.id))
        .limit(limit);
      return rows.map((row) => ({
        ...row,
        quests: row.quests ?? 0,
        discoveries: row.discoveries ?? 0,
      }));
    },
  };
}
