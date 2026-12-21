/**
 * Drizzle implementation of EmailVerificationRepository (M4.1, docs/milestones/M4.1.md §4.2,
 * ADR 0011). Only SHA-256 hex hashes of the tokens are stored; semantics are documented on the
 * interface in auth/types.ts.
 */
import { and, eq, gt, isNull, lte, or, sql } from 'drizzle-orm';
import type { EmailVerificationRepository } from '../auth/types';
import type { Db } from './db';
import { isUuid } from './pg-errors';
import { account, emailVerificationToken } from './schema';

export function createEmailVerificationRepository(db: Db): EmailVerificationRepository {
  return {
    issue(input, now) {
      return db.transaction(async (tx) => {
        // Superseded (unused) and expired links of the account go; used rows stay so an old
        // clicked link still answers `already_verified`.
        await tx
          .delete(emailVerificationToken)
          .where(
            and(
              eq(emailVerificationToken.accountId, input.accountId),
              or(isNull(emailVerificationToken.usedAt), lte(emailVerificationToken.expiresAt, now)),
            ),
          );
        await tx.insert(emailVerificationToken).values({
          tokenHash: input.tokenHash,
          accountId: input.accountId,
          createdAt: now,
          expiresAt: input.expiresAt,
        });
      });
    },

    consume(tokenHash, now) {
      return db.transaction(async (tx) => {
        // The row lock serialises parallel consumes of the same token: the second one waits,
        // then sees `used_at` set and answers `used`.
        const [row] = await tx
          .select({
            accountId: emailVerificationToken.accountId,
            expiresAt: emailVerificationToken.expiresAt,
            usedAt: emailVerificationToken.usedAt,
          })
          .from(emailVerificationToken)
          .where(eq(emailVerificationToken.tokenHash, tokenHash))
          .limit(1)
          .for('update');
        if (!row) return { ok: false, reason: 'not_found' } as const;
        if (row.usedAt !== null) {
          return { ok: false, reason: 'used', accountId: row.accountId } as const;
        }
        if (row.expiresAt.getTime() <= now.getTime()) {
          return { ok: false, reason: 'expired', accountId: row.accountId } as const;
        }
        await tx
          .update(emailVerificationToken)
          .set({ usedAt: now })
          .where(eq(emailVerificationToken.tokenHash, tokenHash));
        await tx
          .update(account)
          .set({ emailVerifiedAt: now, version: sql`${account.version} + 1` })
          .where(and(eq(account.id, row.accountId), isNull(account.emailVerifiedAt)));
        await tx
          .delete(emailVerificationToken)
          .where(
            and(
              eq(emailVerificationToken.accountId, row.accountId),
              isNull(emailVerificationToken.usedAt),
            ),
          );
        return { ok: true, accountId: row.accountId } as const;
      });
    },

    async hasActiveToken(accountId, now) {
      if (!isUuid(accountId)) return false;
      const [row] = await db
        .select({ one: sql<number>`1` })
        .from(emailVerificationToken)
        .where(
          and(
            eq(emailVerificationToken.accountId, accountId),
            isNull(emailVerificationToken.usedAt),
            gt(emailVerificationToken.expiresAt, now),
          ),
        )
        .limit(1);
      return row !== undefined;
    },
  };
}
