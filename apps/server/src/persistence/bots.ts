/**
 * Drizzle implementation of BotRepository (M4.19, ADR 0064). Semantics are documented on the interface in
 * bots/types.ts.
 */
import { and, asc, desc, eq, inArray, isNotNull, isNull, notInArray } from 'drizzle-orm';
import { BOTS_LIMITS, type GmBotsReport } from '@ronnage/protocol';
import { BOT_PASSWORD_HASH, type BotProfile, type BotRepository } from '../bots/types';
import { retire } from './characters';
import type { Db } from './db';
import { isUniqueViolation, isUuid } from './pg-errors';
import { account, botControl, botLoadRun, botProfile, character } from './schema';

const NAME_UNIQUE_INDEX = 'character_name_key_live_uq';
const SLOT_PRIMARY_KEY = 'bot_profile_pkey';
/** Ends the transaction of `restart` with nothing changed. */
class NotYet extends Error {}

/** `bot_control` has one row. */
const CONTROL_ID = 1;

type LoadRunRow = typeof botLoadRun.$inferSelect;

/** An ended run; null for the open one. */
function toReport(row: LoadRunRow): GmBotsReport | null {
  if (row.endedAt === null || row.outcome === null) return null;
  return {
    id: row.id,
    startedAt: row.startedAt.getTime(),
    endedAt: row.endedAt.getTime(),
    startedBy: row.startedBy,
    outcome: row.outcome,
    serverVersion: row.serverVersion,
    budgetMs: row.budgetMs,
    count: row.count,
    minutes: row.minutes,
    steps: row.steps,
  };
}

export function createBotRepository(db: Db): BotRepository {
  return {
    profiles() {
      return db
        .select({
          slot: botProfile.slot,
          accountId: botProfile.accountId,
          characterId: botProfile.characterId,
          name: character.name,
          classId: character.classId,
        })
        .from(botProfile)
        .innerJoin(
          character,
          and(eq(character.id, botProfile.characterId), isNull(character.deletedAt)),
        )
        .orderBy(asc(botProfile.slot));
    },

    async create({ slot, email, character: look }, now) {
      try {
        return await db.transaction(async (tx) => {
          const [owner] = await tx
            .insert(account)
            .values({
              email,
              passwordHash: BOT_PASSWORD_HASH,
              kind: 'bot',
              emailVerifiedAt: now,
            })
            .returning({ id: account.id });
          if (!owner) throw new Error('bot account insert returned no row');
          const [row] = await tx
            .insert(character)
            .values({ ...look, appearance: { ...look.appearance }, accountId: owner.id })
            .returning({ id: character.id, name: character.name, classId: character.classId });
          if (!row) throw new Error('bot character insert returned no row');
          const ids = { slot, accountId: owner.id, characterId: row.id };
          await tx.insert(botProfile).values(ids);
          return {
            ok: true,
            profile: { ...ids, name: row.name, classId: row.classId },
          } as const;
        });
      } catch (error) {
        // The failed INSERT rolled everything back, the account included.
        if (isUniqueViolation(error, NAME_UNIQUE_INDEX)) return { ok: false, reason: 'name_taken' };
        if (isUniqueViolation(error, SLOT_PRIMARY_KEY)) return { ok: false, reason: 'slot_taken' };
        throw error;
      }
    },

    async rename({ slot, accountId, characterId, name }, to) {
      if (!isUuid(characterId)) return 'gone';
      const itsBot = db
        .select({ id: botProfile.characterId })
        .from(botProfile)
        .innerJoin(account, and(eq(account.id, botProfile.accountId), eq(account.kind, 'bot')))
        .where(and(eq(botProfile.slot, slot), eq(botProfile.accountId, accountId)));
      try {
        const rows = await db
          .update(character)
          // Not `updated_at`: it says when the character was played last. Not `version`: no state changes.
          .set({ name: to.name, nameKey: to.nameKey })
          .where(
            and(
              eq(character.id, characterId),
              eq(character.accountId, accountId),
              eq(character.name, name),
              isNull(character.deletedAt),
              inArray(character.id, itsBot),
            ),
          )
          .returning({ id: character.id });
        return rows.length > 0 ? 'renamed' : 'gone';
      } catch (error) {
        if (isUniqueViolation(error, NAME_UNIQUE_INDEX)) return 'name_taken';
        throw error;
      }
    },

    async restart(bots, mayGo) {
      try {
        return await db.transaction(async (tx) => {
          const renewed: BotProfile[] = [];
          for (const { profile, character: next } of bots) {
            const { slot, accountId, characterId } = profile;
            if (!isUuid(accountId) || !isUuid(characterId)) continue;
            // Account, then character: the order of `create` and `softDelete`. The kind is asked under the lock.
            const [owner] = await tx
              .select({ id: account.id })
              .from(account)
              .where(and(eq(account.id, accountId), eq(account.kind, 'bot')))
              .for('update');
            if (!owner) continue;
            const itsSlot = and(
              eq(botProfile.slot, slot),
              eq(botProfile.accountId, accountId),
              eq(botProfile.characterId, characterId),
            );
            const [held] = await tx
              .select({ slot: botProfile.slot })
              .from(botProfile)
              .where(itsSlot)
              .for('update');
            if (!held) continue;
            const [old] = await tx
              .select({ id: character.id })
              .from(character)
              .where(
                and(
                  eq(character.id, characterId),
                  eq(character.accountId, accountId),
                  isNull(character.deletedAt),
                ),
              )
              .for('update');
            if (!old) continue;
            if (!mayGo(characterId)) throw new NotYet();
            await retire(tx, characterId);
            const [row] = await tx
              .insert(character)
              .values({ ...next, appearance: { ...next.appearance }, accountId })
              .returning({ id: character.id, name: character.name, classId: character.classId });
            if (!row) throw new Error('bot character insert returned no row');
            await tx.update(botProfile).set({ characterId: row.id }).where(itsSlot);
            renewed.push({
              slot,
              accountId,
              characterId: row.id,
              name: row.name,
              classId: row.classId,
            });
          }
          return renewed;
        });
      } catch (error) {
        if (error instanceof NotYet) return null;
        throw error;
      }
    },

    async life() {
      const [row] = await db.select().from(botControl).where(eq(botControl.id, CONTROL_ID));
      if (!row) return null;
      return {
        on: row.lifeOn,
        count: row.lifeCount,
        hours: row.lifeHours,
        regions: row.lifeRegions,
        endsAt: row.lifeEndsAt,
      };
    },

    async saveLife(wish, by, now) {
      const values = {
        lifeOn: wish.on,
        lifeCount: wish.count,
        lifeHours: wish.hours,
        lifeRegions: [...wish.regions],
        lifeEndsAt: wish.endsAt,
        changedAt: now,
        changedBy: by,
      };
      await db
        .insert(botControl)
        .values({ id: CONTROL_ID, ...values })
        .onConflictDoUpdate({ target: botControl.id, set: values });
    },

    async startRun(run, now) {
      const [row] = await db
        .insert(botLoadRun)
        .values({ ...run, startedAt: now })
        .onConflictDoNothing()
        .returning({ id: botLoadRun.id });
      return row?.id ?? null;
    },

    async saveSteps(id, steps) {
      if (!isUuid(id)) return;
      await db
        .update(botLoadRun)
        .set({ steps: [...steps] })
        .where(and(eq(botLoadRun.id, id), isNull(botLoadRun.endedAt)));
    },

    async endRun(id, outcome, steps, now) {
      if (!isUuid(id)) return null;
      return db.transaction(async (tx) => {
        const [row] = await tx
          .update(botLoadRun)
          .set({ endedAt: now, outcome, steps: [...steps] })
          .where(and(eq(botLoadRun.id, id), isNull(botLoadRun.endedAt)))
          .returning();
        if (!row) return null;
        const newest = tx
          .select({ id: botLoadRun.id })
          .from(botLoadRun)
          .where(isNotNull(botLoadRun.endedAt))
          .orderBy(desc(botLoadRun.startedAt), desc(botLoadRun.id))
          .limit(BOTS_LIMITS.keptReports);
        await tx
          .delete(botLoadRun)
          .where(and(isNotNull(botLoadRun.endedAt), notInArray(botLoadRun.id, newest)));
        return toReport(row);
      });
    },

    async closeOpenRuns(now) {
      const closed = await db
        .update(botLoadRun)
        .set({ endedAt: now, outcome: 'restart' })
        .where(isNull(botLoadRun.endedAt))
        .returning({ id: botLoadRun.id });
      return closed.length;
    },

    async reports(limit) {
      const rows = await db
        .select()
        .from(botLoadRun)
        .where(isNotNull(botLoadRun.endedAt))
        .orderBy(desc(botLoadRun.startedAt), desc(botLoadRun.id))
        .limit(Math.min(BOTS_LIMITS.keptReports, Math.max(1, Math.floor(limit))));
      return rows.flatMap((row) => toReport(row) ?? []);
    },
  };
}
