import { and, asc, count, eq, sql } from 'drizzle-orm';
import type { CharacterRecord, CharacterRepository } from '../characters/types';
import type { Db } from './db';
import { isUniqueViolation, isUuid } from './pg-errors';
import { account, character, type Character } from './schema';

const NAME_UNIQUE_INDEX = 'character_name_key_uq';

export function toCharacterRecord(row: Character): CharacterRecord {
  return {
    id: row.id,
    accountId: row.accountId,
    name: row.name,
    classId: row.classId,
    level: row.level,
    xp: row.xp,
    sp: row.sp,
    zoneId: row.zoneId,
    x: row.x,
    z: row.z,
    heading: row.heading,
    hp: row.hp,
    mp: row.mp,
    karma: row.karma,
    pkCount: row.pkCount,
    appearance: row.appearance,
    version: row.version,
    createdAt: row.createdAt,
  };
}

/** Drizzle implementation of CharacterRepository (docs/milestones/M1.md §4). */
export function createCharacterRepository(db: Db): CharacterRepository {
  return {
    async listByAccount(accountId) {
      if (!isUuid(accountId)) return [];
      const rows = await db
        .select()
        .from(character)
        .where(eq(character.accountId, accountId))
        .orderBy(asc(character.createdAt), asc(character.id));
      return rows.map(toCharacterRecord);
    },

    async findOwned(accountId, characterId) {
      if (!isUuid(accountId) || !isUuid(characterId)) return null;
      const [row] = await db
        .select()
        .from(character)
        .where(and(eq(character.id, characterId), eq(character.accountId, accountId)))
        .limit(1);
      return row ? toCharacterRecord(row) : null;
    },

    async create(input, maxPerAccount) {
      try {
        return await db.transaction(async (tx) => {
          // Serialises concurrent creations of one account so the count below stays true.
          const [owner] = await tx
            .select({ id: account.id })
            .from(account)
            .where(eq(account.id, input.accountId))
            .for('update');
          if (!owner) throw new Error('character create: account does not exist');

          const [existing] = await tx
            .select({ n: count() })
            .from(character)
            .where(eq(character.accountId, input.accountId));
          if ((existing?.n ?? 0) >= maxPerAccount) {
            return { ok: false, reason: 'limit_reached' } as const;
          }

          const [row] = await tx
            .insert(character)
            .values({
              accountId: input.accountId,
              name: input.name,
              nameKey: input.nameKey,
              classId: input.classId,
              zoneId: input.zoneId,
              x: input.x,
              z: input.z,
              hp: input.hp,
              mp: input.mp,
              appearance: { ...input.appearance },
            })
            .returning();
          if (!row) throw new Error('character insert returned no row');
          return { ok: true, character: toCharacterRecord(row) } as const;
        });
      } catch (error) {
        // The failed INSERT aborted the transaction; it is rolled back by now.
        if (isUniqueViolation(error, NAME_UNIQUE_INDEX)) return { ok: false, reason: 'name_taken' };
        throw error;
      }
    },

    async saveState(update) {
      if (!isUuid(update.characterId)) return { ok: false, reason: 'not_found' };
      const [saved] = await db
        .update(character)
        .set({
          zoneId: update.zoneId,
          x: update.x,
          z: update.z,
          heading: update.heading,
          hp: update.hp,
          mp: update.mp,
          // M4: absent = column unchanged (callers written before M4).
          ...(update.level === undefined ? {} : { level: update.level }),
          ...(update.xp === undefined ? {} : { xp: update.xp }),
          ...(update.sp === undefined ? {} : { sp: update.sp }),
          updatedAt: sql`now()`,
          ...(update.leftWorld ? { lastSeenAt: sql`now()` } : {}),
          version: sql`${character.version} + 1`,
        })
        .where(
          and(eq(character.id, update.characterId), eq(character.version, update.expectedVersion)),
        )
        .returning({ version: character.version });
      if (saved) return { ok: true, version: saved.version };

      const [exists] = await db
        .select({ id: character.id })
        .from(character)
        .where(eq(character.id, update.characterId))
        .limit(1);
      return { ok: false, reason: exists ? 'version_conflict' : 'not_found' };
    },
  };
}
