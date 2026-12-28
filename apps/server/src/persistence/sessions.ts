import { and, eq, gt, isNull, lt, notExists } from 'drizzle-orm';
import type { SessionRecord, SessionRepository } from '../auth/types';
import type { Db } from './db';
import { account, session, type Session } from './schema';

function toRecord(row: Session): SessionRecord {
  return {
    tokenHash: row.tokenHash,
    accountId: row.accountId,
    familyId: row.familyId,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    rotatedAt: row.rotatedAt,
    revokedAt: row.revokedAt,
    credentialsEpoch: row.credentialsEpoch,
  };
}

/** Drizzle implementation of SessionRepository (refresh-token families, ADR 0005). */
export function createSessionRepository(db: Db): SessionRepository {
  return {
    async insert(input) {
      await db.insert(session).values({
        tokenHash: input.tokenHash,
        accountId: input.accountId,
        familyId: input.familyId,
        expiresAt: input.expiresAt,
        credentialsEpoch: input.credentialsEpoch,
      });
    },

    async findByHash(tokenHash) {
      const [row] = await db
        .select()
        .from(session)
        .where(eq(session.tokenHash, tokenHash))
        .limit(1);
      return row ? toRecord(row) : null;
    },

    rotate(tokenHash, successor, now) {
      return db.transaction(async (tx) => {
        // A concurrent rotation blocks on the row lock and then re-checks the WHERE clause
        // (READ COMMITTED), so exactly one request wins.
        const [rotated] = await tx
          .update(session)
          .set({ rotatedAt: now })
          .where(
            and(
              eq(session.tokenHash, tokenHash),
              isNull(session.rotatedAt),
              isNull(session.revokedAt),
            ),
          )
          .returning({
            accountId: session.accountId,
            familyId: session.familyId,
            credentialsEpoch: session.credentialsEpoch,
          });
        if (!rotated) return false;
        await tx.insert(session).values({
          tokenHash: successor.tokenHash,
          accountId: rotated.accountId,
          familyId: rotated.familyId,
          expiresAt: successor.expiresAt,
          // A successor never outlives a password change that its predecessor predates.
          credentialsEpoch: rotated.credentialsEpoch,
        });
        return true;
      });
    },

    async extend(tokenHash, expiresAt, now) {
      const rows = await db
        .update(session)
        .set({ expiresAt })
        .where(
          and(
            eq(session.tokenHash, tokenHash),
            isNull(session.rotatedAt),
            isNull(session.revokedAt),
            gt(session.expiresAt, now),
          ),
        )
        .returning({ tokenHash: session.tokenHash });
      return rows.length > 0;
    },

    async revokeFamily(familyId, now) {
      await db
        .update(session)
        .set({ revokedAt: now })
        .where(and(eq(session.familyId, familyId), isNull(session.revokedAt)));
    },

    async deleteExpired(accountId, now) {
      await db
        .delete(session)
        .where(and(eq(session.accountId, accountId), lt(session.expiresAt, now)));
    },

    async deleteStale(before) {
      const guest = db
        .select({ id: account.id })
        .from(account)
        .where(and(eq(account.id, session.accountId), eq(account.kind, 'guest')));
      const { rowCount } = await db
        .delete(session)
        .where(and(lt(session.expiresAt, before), notExists(guest)));
      return rowCount ?? 0;
    },
  };
}
