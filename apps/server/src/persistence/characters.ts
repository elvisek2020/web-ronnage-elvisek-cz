import { and, asc, count, eq, isNull, or, sql } from 'drizzle-orm';
import type {
  CharacterRecord,
  CharacterRepository,
  CharacterStateUpdate,
  DeleteDecision,
} from '../characters/types';
import type { Db } from './db';
import { isUniqueViolation, isUuid } from './pg-errors';
import {
  account,
  accountSetting,
  character,
  characterHotbar,
  characterQuestDone,
  type Character,
} from './schema';

/** M4.11 (migration 0013): the name key is unique among live characters only. */
export const NAME_UNIQUE_INDEX = 'character_name_key_live_uq';

/** M4.11: `deleted_at IS NULL`. */
const live = isNull(character.deletedAt);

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
    answer: row.answer,
    answerRank: row.answerRank,
    appearance: row.appearance,
    version: row.version,
    createdAt: row.createdAt,
    // A new row has one time in both columns; after that only `writeState` moves `updated_at`.
    lastPlayedAt: row.updatedAt > row.createdAt ? row.updatedAt : null,
  };
}

/** The guarded UPDATE of `saveState`: the new version, undefined when the version did not match. */
async function writeState(
  executor: Pick<Db, 'update'>,
  update: CharacterStateUpdate,
): Promise<number | undefined> {
  const [saved] = await executor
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
      // R3: with the points a button cost, or not at all. A candle changes the answer (`InventoryRepository.apply`), a save never does.
      ...(update.answered
        ? {
            answer: sql`coalesce(${character.answer}, ${update.answered.answer})`,
            answerRank: update.answered.rank,
          }
        : {}),
      updatedAt: sql`now()`,
      ...(update.leftWorld ? { lastSeenAt: sql`now()` } : {}),
      version: sql`${character.version} + 1`,
    })
    .where(and(eq(character.id, update.characterId), eq(character.version, update.expectedVersion)))
    .returning({ version: character.version });
  return saved?.version;
}

/**
 * The soft delete itself (ADR 0042), for `softDelete` and for the bots that start again (`BotRepository.restart`).
 * The caller holds the locks of the account and of this living character.
 */
export async function retire(
  tx: Pick<Db, 'update' | 'delete'>,
  characterId: string,
): Promise<Character> {
  const [deleted] = await tx
    .update(character)
    .set({
      deletedAt: sql`now()`,
      updatedAt: sql`now()`,
      version: sql`${character.version} + 1`,
    })
    .where(eq(character.id, characterId))
    .returning();
  if (!deleted) throw new Error('character soft delete updated no row');
  // The bar and the settings (M4.16) have no history value; items, ledger, loot claims, audit and
  // reports stay.
  await tx.delete(characterHotbar).where(eq(characterHotbar.characterId, characterId));
  await tx.delete(accountSetting).where(eq(accountSetting.characterId, characterId));
  return deleted;
}

/**
 * Locks the account, then its living character (undefined = there is none): the same lock as `create`, so whatever happens to the
 * characters of one account happens one after another.
 */
async function lockLiving(
  tx: Pick<Db, 'select'>,
  accountId: string,
  characterId: string,
): Promise<Character | undefined> {
  const [owner] = await tx
    .select({ id: account.id })
    .from(account)
    .where(eq(account.id, accountId))
    .for('update');
  if (!owner) return undefined;
  const [row] = await tx
    .select()
    .from(character)
    .where(and(eq(character.id, characterId), eq(character.accountId, accountId), live))
    .for('update');
  return row;
}

/** Drizzle implementation of CharacterRepository (docs/milestones/M1.md §4). */
export function createCharacterRepository(db: Db): CharacterRepository {
  return {
    async listByAccount(accountId) {
      if (!isUuid(accountId)) return [];
      const rows = await db
        .select()
        .from(character)
        .where(and(eq(character.accountId, accountId), live))
        .orderBy(asc(character.createdAt), asc(character.id));
      return rows.map(toCharacterRecord);
    },

    async findOwned(accountId, characterId) {
      if (!isUuid(accountId) || !isUuid(characterId)) return null;
      const [row] = await db
        .select()
        .from(character)
        .where(and(eq(character.id, characterId), eq(character.accountId, accountId), live))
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

          // M4.11: the limit counts live characters; `firstOfAccount` (telemetry) any row ever.
          const [existing] = await tx
            .select({
              all: count(),
              live: sql<number>`count(*) filter (where ${character.deletedAt} is null)`.mapWith(
                Number,
              ),
            })
            .from(character)
            .where(eq(character.accountId, input.accountId));
          const before = existing?.live ?? 0;
          const everBefore = existing?.all ?? 0;
          if (before >= maxPerAccount) {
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
          return {
            ok: true,
            character: toCharacterRecord(row),
            firstOfAccount: everBefore === 0,
          } as const;
        });
      } catch (error) {
        // The failed INSERT aborted the transaction; it is rolled back by now.
        if (isUniqueViolation(error, NAME_UNIQUE_INDEX)) return { ok: false, reason: 'name_taken' };
        throw error;
      }
    },

    async saveState(update) {
      if (!isUuid(update.characterId)) return { ok: false, reason: 'not_found' };
      const { characterId, questXp = [] } = update;
      const version =
        questXp.length === 0
          ? await writeState(db, update)
          : // M6.1 (ADR 0051): the level that contains the XP and its marks are one transaction.
            await db.transaction(async (tx) => {
              const saved = await writeState(tx, update);
              if (saved === undefined) return undefined;
              await tx
                .update(characterQuestDone)
                .set({ xpApplied: true })
                .where(
                  and(
                    eq(characterQuestDone.characterId, characterId),
                    or(
                      ...questXp.map(({ questId, period }) =>
                        and(
                          eq(characterQuestDone.questId, questId),
                          eq(characterQuestDone.period, period),
                        ),
                      ),
                    ),
                  ),
                );
              return saved;
            });
      if (version !== undefined) return { ok: true, version };

      const [exists] = await db
        .select({ id: character.id })
        .from(character)
        .where(eq(character.id, update.characterId))
        .limit(1);
      return { ok: false, reason: exists ? 'version_conflict' : 'not_found' };
    },

    async firstCharacterIdOfAccount(accountId) {
      if (!isUuid(accountId)) return null;
      const [row] = await db
        .select({ id: character.id })
        .from(character)
        // G1 (ADR 0098): the funnel of newcomers knows players only.
        .innerJoin(account, and(eq(account.id, character.accountId), eq(account.kind, 'player')))
        .where(eq(character.accountId, accountId))
        .orderBy(asc(character.createdAt), asc(character.id))
        .limit(1);
      return row?.id ?? null;
    },

    async softDelete(accountId, characterId, decide) {
      if (!isUuid(accountId) || !isUuid(characterId)) return { ok: false, reason: 'not_found' };
      return db.transaction(async (tx) => {
        const row = await lockLiving(tx, accountId, characterId);
        if (!row) return { ok: false, reason: 'not_found' } as const;

        // Synchronous verdict under both row locks (presence gate, typed name; ADR 0042).
        const decision: DeleteDecision = decide(toCharacterRecord(row));
        if (decision !== 'ok') return { ok: false, reason: decision } as const;

        return { ok: true, character: toCharacterRecord(await retire(tx, characterId)) } as const;
      });
    },

    async chooseName(accountId, characterId, { name, nameKey }, decide) {
      if (!isUuid(accountId) || !isUuid(characterId)) return { ok: false, reason: 'not_found' };
      try {
        return await db.transaction(async (tx) => {
          const row = await lockLiving(tx, accountId, characterId);
          if (!row) return { ok: false, reason: 'not_found' } as const;
          const decision = decide(toCharacterRecord(row));
          if (decision !== 'ok') return { ok: false, reason: decision } as const;
          const [renamed] = await tx
            .update(character)
            .set({ name, nameKey })
            .where(eq(character.id, characterId))
            .returning();
          if (!renamed) throw new Error('character name updated no row');
          return { ok: true, character: toCharacterRecord(renamed) } as const;
        });
      } catch (error) {
        if (isUniqueViolation(error, NAME_UNIQUE_INDEX)) return { ok: false, reason: 'name_taken' };
        throw error;
      }
    },
  };
}
