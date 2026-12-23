/**
 * Drizzle implementation of QuestRepository (M6.1, ADR 0051, docs/milestones/M6.1.md §7.4). Semantics
 * are documented on the interface in characters/quests.ts. This repository only writes RUNNING quests
 * (`character_quest`); a done row appears with the reward in `createInventoryRepository.apply` and is
 * marked paid with the saved level in `createCharacterRepository.saveState`. All three lock the
 * `character` row first, so they run one after another.
 *
 * Also the read side and the `abandon` of the operator CLI `quests` (`createQuestAdminRepository`).
 */
import { and, asc, eq, gte, inArray, lt, ne, or, sql } from 'drizzle-orm';
import type { QuestAdminRepository } from '../characters/quest-admin';
import {
  decodeQuestProgress,
  encodeQuestProgress,
  type ActiveQuestRow,
  type QuestLogChanges,
  type QuestRepository,
  type StoredQuestLog,
} from '../characters/quests';
import type { Db } from './db';
import { insertAudit } from './moderation';
import { isUuid } from './pg-errors';
import {
  character,
  characterQuest,
  characterQuestDone,
  type CharacterQuestDoneRow,
  type CharacterQuestRow,
} from './schema';

const toActiveRow = (row: CharacterQuestRow): ActiveQuestRow => ({
  questId: row.questId,
  period: row.period,
  stage: row.stage,
  ...decodeQuestProgress(row.progress),
});

const activeOf = (db: Pick<Db, 'select'>, characterId: string) =>
  db
    .select()
    .from(characterQuest)
    .where(eq(characterQuest.characterId, characterId))
    .orderBy(asc(characterQuest.acceptedAt), asc(characterQuest.questId));

export function createQuestRepository(db: Db): QuestRepository {
  return {
    async load(characterId, { contractsSince }): Promise<StoredQuestLog> {
      // A malformed id can own no rows (and would make postgres reject the uuid cast).
      if (!isUuid(characterId)) return { active: [], done: [], contractsDone: [], unpaid: [] };
      // Running rows FIRST: a hand-in committing between the two reads then shows as running and
      // done, and the caller drops the running one (`mergeQuestLog`). The other way round it would
      // be in neither list.
      const active = await activeOf(db, characterId);
      const finished: CharacterQuestDoneRow[] = await db
        .select()
        .from(characterQuestDone)
        .where(
          and(
            eq(characterQuestDone.characterId, characterId),
            or(
              eq(characterQuestDone.period, ''),
              gte(characterQuestDone.period, contractsSince),
              eq(characterQuestDone.xpApplied, false),
            ),
          ),
        )
        .orderBy(asc(characterQuestDone.completedAt), asc(characterQuestDone.questId));
      return {
        active: active.map(toActiveRow),
        done: finished.filter((row) => row.period === '').map((row) => row.questId),
        contractsDone: finished
          .filter((row) => row.period !== '' && row.period >= contractsSince)
          .map(({ questId, period }) => ({ questId, period })),
        unpaid: finished
          .filter((row) => !row.xpApplied)
          .map(({ questId, period, xp, sp }) => ({ questId, period, xp, sp })),
      };
    },

    async saveActive(characterId, changes: QuestLogChanges): Promise<void> {
      const { remove = [], insert = [], update = [] } = changes;
      if (remove.length + insert.length + update.length === 0) return;
      if (!isUuid(characterId)) return;
      await db.transaction(async (tx) => {
        const [owner] = await tx
          .select({ id: character.id })
          .from(character)
          .where(eq(character.id, characterId))
          .for('update');
        if (!owner) return;
        const rowOf = (questId: string, period: string) =>
          and(
            eq(characterQuest.characterId, characterId),
            eq(characterQuest.questId, questId),
            eq(characterQuest.period, period),
          );
        for (const { questId, period } of remove) {
          await tx.delete(characterQuest).where(rowOf(questId, period));
        }
        if (insert.length > 0) {
          // Under the row lock: a hand-in cannot commit between this read and the insert.
          const ids = insert.map((row) => row.questId);
          const finished = await tx
            .select({ questId: characterQuestDone.questId, period: characterQuestDone.period })
            .from(characterQuestDone)
            .where(
              and(
                eq(characterQuestDone.characterId, characterId),
                inArray(characterQuestDone.questId, ids),
              ),
            );
          const fresh = insert.filter(
            (row) => !finished.some((f) => f.questId === row.questId && f.period === row.period),
          );
          if (fresh.length > 0) {
            await tx
              .insert(characterQuest)
              .values(
                fresh.map((row) => ({
                  characterId,
                  questId: row.questId,
                  period: row.period,
                  stage: row.stage,
                  progress: encodeQuestProgress(row),
                })),
              )
              .onConflictDoNothing();
          }
        }
        for (const row of update) {
          await tx
            .update(characterQuest)
            .set({
              stage: row.stage,
              progress: encodeQuestProgress(row),
              updatedAt: sql`now()`,
            })
            .where(rowOf(row.questId, row.period));
        }
      });
    },

    async deleteContractsBefore(day): Promise<number> {
      const deleted = await db
        .delete(characterQuestDone)
        .where(
          and(
            ne(characterQuestDone.period, ''),
            lt(characterQuestDone.period, day),
            eq(characterQuestDone.xpApplied, true),
          ),
        )
        .returning({ questId: characterQuestDone.questId });
      return deleted.length;
    },
  };
}

/** Read side and `abandon` of the operator CLI `quests`. */
export function createQuestAdminRepository(db: Db): QuestAdminRepository {
  return {
    async show(characterId) {
      if (!isUuid(characterId)) return null;
      const [row] = await db
        .select({ updatedAt: character.updatedAt, lastSeenAt: character.lastSeenAt })
        .from(character)
        .where(eq(character.id, characterId));
      if (!row) return null;
      const active = await activeOf(db, characterId);
      const done = await db
        .select()
        .from(characterQuestDone)
        .where(eq(characterQuestDone.characterId, characterId))
        .orderBy(asc(characterQuestDone.completedAt), asc(characterQuestDone.questId));
      return {
        savedAt: row.updatedAt,
        lastSeenAt: row.lastSeenAt,
        active: active.map((entry) => ({ ...toActiveRow(entry), acceptedAt: entry.acceptedAt })),
        done: done.map(({ questId, period, xp, sp, xpApplied, completedAt }) => ({
          questId,
          period,
          xp,
          sp,
          xpApplied,
          completedAt,
        })),
      };
    },

    abandon(characterId, questId, { audit, isOnline }, now) {
      if (!isUuid(characterId)) return Promise.resolve('not_found');
      return db.transaction(async (tx) => {
        // The lock of every other writer: no save, hand-in or progress write runs meanwhile.
        const [row] = await tx
          .select({
            accountId: character.accountId,
            updatedAt: character.updatedAt,
            lastSeenAt: character.lastSeenAt,
          })
          .from(character)
          .where(eq(character.id, characterId))
          .for('update');
        if (!row) return 'not_found';
        const online = isOnline({ savedAt: row.updatedAt, lastSeenAt: row.lastSeenAt });
        const gone = online
          ? []
          : await tx
              .delete(characterQuest)
              .where(
                and(
                  eq(characterQuest.characterId, characterId),
                  eq(characterQuest.questId, questId),
                ),
              )
              .returning({ questId: characterQuest.questId });
        const result = online ? 'online' : gone.length > 0 ? 'ok' : 'not_active';
        await insertAudit(
          tx,
          { ...audit, targetAccountId: row.accountId, result, applied: result === 'ok' },
          now,
        );
        return result;
      });
    },
  };
}
