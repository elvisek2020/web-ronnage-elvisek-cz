/**
 * Drizzle implementation of PasswordResetRepository (P1, docs/milestones/P1.md §3.3, ADR 0018).
 * Only SHA-256 hex hashes of the tokens are stored; semantics are documented on the interface in
 * auth/types.ts.
 */
import { and, eq, isNull, lte, or, sql } from 'drizzle-orm';
import type { PasswordResetRepository } from '../auth/types';
import type { Db } from './db';
import { account, emailVerificationToken, passwordResetToken, session } from './schema';

export function createPasswordResetRepository(db: Db): PasswordResetRepository {
  return {
    issue(input, now) {
      return db.transaction(async (tx) => {
        // Newest link wins: unused (superseded) and expired links of the account go. Used rows stay
        // until housekeeping removes them, so an old clicked link answers `used` meanwhile.
        await tx
          .delete(passwordResetToken)
          .where(
            and(
              eq(passwordResetToken.accountId, input.accountId),
              or(isNull(passwordResetToken.usedAt), lte(passwordResetToken.expiresAt, now)),
            ),
          );
        await tx.insert(passwordResetToken).values({
          tokenHash: input.tokenHash,
          accountId: input.accountId,
          createdAt: now,
          expiresAt: input.expiresAt,
        });
      });
    },

    async peek(tokenHash, now) {
      const [row] = await db
        .select({
          accountId: passwordResetToken.accountId,
          expiresAt: passwordResetToken.expiresAt,
          usedAt: passwordResetToken.usedAt,
        })
        .from(passwordResetToken)
        .where(eq(passwordResetToken.tokenHash, tokenHash))
        .limit(1);
      if (!row) return { ok: false, reason: 'not_found' };
      if (row.usedAt !== null) return { ok: false, reason: 'used' };
      if (row.expiresAt.getTime() <= now.getTime()) return { ok: false, reason: 'expired' };
      return { ok: true, accountId: row.accountId };
    },

    consume(tokenHash, passwordHash, now) {
      return db.transaction(async (tx) => {
        // The row lock serialises parallel consumes of the same token: the second one waits,
        // then sees `used_at` set and answers `used`.
        const [row] = await tx
          .select({
            accountId: passwordResetToken.accountId,
            expiresAt: passwordResetToken.expiresAt,
            usedAt: passwordResetToken.usedAt,
          })
          .from(passwordResetToken)
          .where(eq(passwordResetToken.tokenHash, tokenHash))
          .limit(1)
          .for('update');
        if (!row) return { ok: false, reason: 'not_found' } as const;
        if (row.usedAt !== null) return { ok: false, reason: 'used' } as const;
        if (row.expiresAt.getTime() <= now.getTime()) {
          return { ok: false, reason: 'expired' } as const;
        }
        const { accountId } = row;

        await tx
          .update(passwordResetToken)
          .set({ usedAt: now })
          .where(eq(passwordResetToken.tokenHash, tokenHash));

        // Read (and lock) the account first: whether this reset confirms the e-mail is decided by
        // the stored value, not by comparing timestamps after the update. `FOR NO KEY UPDATE`
        // (the lock the UPDATE below takes anyway), not `FOR UPDATE`: the latter would block the
        // FK check of a session INSERT (a racing rotation holding a session row lock this
        // transaction waits for below) and deadlock. Such a successor survives the revoking
        // UPDATE but carries the old `credentials_epoch`, so refresh rejects it.
        const [before] = await tx
          .select({ emailVerifiedAt: account.emailVerifiedAt })
          .from(account)
          .where(eq(account.id, accountId))
          .limit(1)
          .for('no key update');
        const verifiedNow = before !== undefined && before.emailVerifiedAt === null;
        await tx
          .update(account)
          .set({
            passwordHash,
            emailVerifiedAt: sql`COALESCE(${account.emailVerifiedAt}, ${now})`,
            // Sessions created by a login or rotation that races this transaction carry the old
            // epoch and are rejected at their next refresh (ADR 0018).
            credentialsEpoch: sql`${account.credentialsEpoch} + 1`,
            version: sql`${account.version} + 1`,
          })
          .where(eq(account.id, accountId));

        await tx
          .delete(passwordResetToken)
          .where(
            and(eq(passwordResetToken.accountId, accountId), isNull(passwordResetToken.usedAt)),
          );
        await tx
          .delete(emailVerificationToken)
          .where(
            and(
              eq(emailVerificationToken.accountId, accountId),
              isNull(emailVerificationToken.usedAt),
            ),
          );
        const revoked = await tx
          .update(session)
          .set({ revokedAt: now })
          .where(and(eq(session.accountId, accountId), isNull(session.revokedAt)))
          .returning({ tokenHash: session.tokenHash });

        return { ok: true, accountId, verifiedNow, sessionsRevoked: revoked.length } as const;
      });
    },

    async deleteStale(before) {
      const result = await db
        .delete(passwordResetToken)
        .where(
          or(lte(passwordResetToken.expiresAt, before), lte(passwordResetToken.usedAt, before)),
        );
      return result.rowCount ?? 0;
    },
  };
}
