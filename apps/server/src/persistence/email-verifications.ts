/**
 * Drizzle implementation of EmailVerificationRepository (M4.1, docs/milestones/M4.1.md §4.2,
 * ADR 0011). Only SHA-256 hex hashes of the tokens are stored; semantics are documented on the
 * interface in auth/types.ts.
 */
import { and, eq, gt, isNull, lte, or, sql } from 'drizzle-orm';
import type { ConsumeVerificationResult, EmailVerificationRepository } from '../auth/types';
import type { GuestClaim, GuestLink } from '../guests/types';
import { EMAIL_UNIQUE_INDEX } from './accounts';
import type { Db } from './db';
import { isUniqueViolation, isUuid } from './pg-errors';
import { account, type AccountKind, emailVerificationToken } from './schema';

/** What the functions below need of a transaction. */
export type Tx = Pick<Db, 'select' | 'insert' | 'update' | 'delete'>;

/**
 * Locks an account and tells its kind (null = gone). `FOR NO KEY UPDATE`, the lock of the UPDATE that follows: `FOR UPDATE` would hold up
 * whoever only inserts a row that refers to the account, and `issue` of a player, which holds his links by then, would be a deadlock.
 */
export async function lockAccount(tx: Tx, accountId: string): Promise<AccountKind | null> {
  const [row] = await tx
    .select({ kind: account.kind })
    .from(account)
    .where(eq(account.id, accountId))
    .for('no key update');
  return row?.kind ?? null;
}

/**
 * A new link in place of the account's unused (superseded) and expired ones; used rows stay, so an old clicked link still answers
 * `already_verified`.
 */
export async function replaceLink(
  tx: Tx,
  link: GuestLink,
  claim: GuestClaim | null,
  now: Date,
): Promise<void> {
  await tx
    .delete(emailVerificationToken)
    .where(
      and(
        eq(emailVerificationToken.accountId, link.accountId),
        or(isNull(emailVerificationToken.usedAt), lte(emailVerificationToken.expiresAt, now)),
      ),
    );
  await tx.insert(emailVerificationToken).values({
    tokenHash: link.tokenHash,
    accountId: link.accountId,
    createdAt: now,
    expiresAt: link.expiresAt,
    claimEmail: claim?.email ?? null,
    claimPasswordHash: claim?.passwordHash ?? null,
  });
}

async function deleteUnusedLinks(tx: Tx, accountId: string): Promise<void> {
  await tx
    .delete(emailVerificationToken)
    .where(
      and(eq(emailVerificationToken.accountId, accountId), isNull(emailVerificationToken.usedAt)),
    );
}

/**
 * G1 (ADR 0098): the guest becomes a player, in ONE update (`account_guest_ck`). `credentials_epoch` stays: his one session is the one he
 * plays with. False = no guest (any more), nothing changed. A taken address is a unique violation of `EMAIL_UNIQUE_INDEX`: the transaction is
 * lost and the caller answers `email_taken`. The caller holds `lockAccount`.
 */
export async function turnGuest(
  tx: Tx,
  accountId: string,
  claim: GuestClaim,
  now: Date,
): Promise<boolean> {
  const turned = await tx
    .update(account)
    .set({
      kind: 'player',
      email: claim.email,
      passwordHash: claim.passwordHash,
      emailVerifiedAt: now,
      version: sql`${account.version} + 1`,
    })
    .where(and(eq(account.id, accountId), eq(account.kind, 'guest')))
    .returning({ id: account.id });
  if (turned.length === 0) return false;
  await deleteUnusedLinks(tx, accountId);
  return true;
}

export function createEmailVerificationRepository(db: Db): EmailVerificationRepository {
  return {
    issue(input, now) {
      return db.transaction(async (tx) => {
        await replaceLink(tx, input, null, now);
      });
    },

    async consume(tokenHash, now) {
      const itsRow = eq(emailVerificationToken.tokenHash, tokenHash);
      let accountId: string | undefined;
      const work = async (tx: Tx): Promise<ConsumeVerificationResult> => {
        const [link] = await tx
          .select({ accountId: emailVerificationToken.accountId })
          .from(emailVerificationToken)
          .where(itsRow);
        if (!link) return { ok: false, reason: 'not_found' };
        accountId = link.accountId;
        // The account first, then its links, like everybody who changes a guest (G1, persistence/guests.ts), or two of them could wait for
        // each other. This lock also serialises parallel consumes of the same token: the second one waits, then sees `used_at` set and
        // answers `used`.
        const kind = await lockAccount(tx, accountId);
        const [row] = await tx
          .select()
          .from(emailVerificationToken)
          .where(itsRow)
          .limit(1)
          .for('update');
        if (!row) return { ok: false, reason: 'not_found' };
        if (row.usedAt !== null) return { ok: false, reason: 'used', accountId };
        if (row.expiresAt.getTime() <= now.getTime()) {
          return { ok: false, reason: 'expired', accountId };
        }
        const { claimEmail, claimPasswordHash } = row;
        const claim =
          claimEmail !== null && claimPasswordHash !== null
            ? { email: claimEmail, passwordHash: claimPasswordHash }
            : null;
        // G1: only an older server mails a link without a claim to a guest, and nobody can have got it.
        if (kind === 'guest' && !claim) return { ok: false, reason: 'not_found' };
        // A used row stays in the table, what it confirmed must not.
        await tx
          .update(emailVerificationToken)
          .set({ usedAt: now, claimEmail: null, claimPasswordHash: null })
          .where(itsRow);
        if (claim) {
          const turned = await turnGuest(tx, accountId, claim, now);
          return turned
            ? { ok: true, accountId, turned: true }
            : { ok: false, reason: 'used', accountId };
        }
        await tx
          .update(account)
          .set({ emailVerifiedAt: now, version: sql`${account.version} + 1` })
          .where(and(eq(account.id, accountId), isNull(account.emailVerifiedAt)));
        await deleteUnusedLinks(tx, accountId);
        return { ok: true, accountId };
      };
      try {
        return await db.transaction(work);
      } catch (error) {
        // Everything rolled back: the guest is one still, and his link keeps its claim.
        if (accountId !== undefined && isUniqueViolation(error, EMAIL_UNIQUE_INDEX)) {
          return { ok: false, reason: 'email_taken', accountId };
        }
        throw error;
      }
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
