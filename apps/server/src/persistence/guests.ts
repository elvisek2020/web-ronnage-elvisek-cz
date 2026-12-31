/**
 * G1 (ADR 0098): Drizzle implementation of GuestRepository. What every method means stands on the interface (guests/types.ts). Whoever changes
 * a guest locks his account first and asks its kind again under the lock.
 */
import {
  and,
  asc,
  count,
  eq,
  gt,
  gte,
  isNotNull,
  isNull,
  lt,
  lte,
  notExists,
  or,
  sql,
} from 'drizzle-orm';
import {
  GUEST_LIMITS,
  GUEST_PASSWORD_HASH,
  type GuestRemovalRule,
  type GuestRepository,
} from '../guests/types';
import { EMAIL_UNIQUE_INDEX, toAccountRecord } from './accounts';
import { NAME_UNIQUE_INDEX, toCharacterRecord } from './characters';
import type { Db } from './db';
import { lockAccount, replaceLink, turnGuest, type Tx } from './email-verifications';
import { isUniqueViolation, isUuid } from './pg-errors';
import { account, character, emailVerificationToken, playerReport, session } from './schema';

const isGuest = eq(account.kind, 'guest');
const before = (now: Date, ms: number) => new Date(now.getTime() - ms);

/** The link of a claim that still works. */
const livingClaim = (now: Date) =>
  and(
    isNotNull(emailVerificationToken.claimEmail),
    isNull(emailVerificationToken.usedAt),
    gt(emailVerificationToken.expiresAt, now),
  );

/** `where` over `account` (one row or many): who may go. WHEN one goes says `leavesAtOf` (accounts-admin/times.ts): change both, a DB test compares them. */
function mayGo(db: Pick<Db, 'select'>, { now, noviceBefore }: GuestRemovalRule) {
  const one = { one: sql<number>`1` };
  const claims = db
    .select(one)
    .from(emailVerificationToken)
    .where(and(eq(emailVerificationToken.accountId, account.id), livingClaim(now)));
  const keys = db
    .select(one)
    .from(session)
    .where(
      and(
        eq(session.accountId, account.id),
        isNull(session.revokedAt),
        isNull(session.rotatedAt),
        gt(session.expiresAt, now),
      ),
    );
  // A new character has one time in both columns, and only the saves of the zone move `updated_at`: never entered = created.
  const beyondNovice = db
    .select(one)
    .from(character)
    .where(
      and(
        eq(character.accountId, account.id),
        isNull(character.deletedAt),
        or(gt(character.level, 1), gte(character.updatedAt, noviceBefore)),
      ),
    );
  const openReports = db
    .select(one)
    .from(playerReport)
    .where(and(eq(playerReport.targetAccountId, account.id), eq(playerReport.status, 'new')));
  // `least` skips a null; a key that lives still ends in the future.
  const keyDied = sql`coalesce((select max(least(${session.expiresAt}, ${session.revokedAt})) from ${session} where ${session.accountId} = ${account.id}), ${account.createdAt})`;
  const reportHold = before(now, GUEST_LIMITS.reportHoldMs).toISOString();
  return and(
    isGuest,
    lte(account.createdAt, before(now, GUEST_LIMITS.dayMs)),
    notExists(claims),
    or(notExists(keys), and(lt(account.createdAt, noviceBefore), notExists(beyondNovice))),
    or(notExists(openReports), sql`${keyDied} <= ${reportHold}::timestamptz`),
  );
}

export function createGuestRepository(db: Db): GuestRepository {
  /** `work` under the lock of the account; `not_a_guest` when it is none (any more). */
  const withGuest = <T>(accountId: string, work: (tx: Tx) => Promise<T>) =>
    db.transaction(async (tx): Promise<T | 'not_a_guest'> => {
      if (!isUuid(accountId) || (await lockAccount(tx, accountId)) !== 'guest')
        return 'not_a_guest';
      return work(tx);
    });

  return {
    async create({ email, character: look, session: key }, now) {
      try {
        return await db.transaction(async (tx) => {
          const [owner] = await tx
            .insert(account)
            .values({ email, passwordHash: GUEST_PASSWORD_HASH, kind: 'guest', createdAt: now })
            .returning();
          if (!owner) throw new Error('guest account insert returned no row');
          const [row] = await tx
            .insert(character)
            .values({
              ...look,
              appearance: { ...look.appearance },
              accountId: owner.id,
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          if (!row) throw new Error('guest character insert returned no row');
          await tx
            .insert(session)
            .values({ ...key, accountId: owner.id, createdAt: now, credentialsEpoch: 0 });
          return {
            ok: true,
            account: toAccountRecord(owner),
            character: toCharacterRecord(row),
          } as const;
        });
      } catch (error) {
        // The failed INSERT rolled everything back, the account included.
        if (isUniqueViolation(error, NAME_UNIQUE_INDEX)) return { ok: false, reason: 'name_taken' };
        throw error;
      }
    },

    async takenNames(prefixKey) {
      const rows = await db
        .select({ nameKey: character.nameKey })
        .from(character)
        .where(
          and(isNull(character.deletedAt), sql`starts_with(${character.nameKey}, ${prefixKey})`),
        );
      return new Set(rows.map(({ nameKey }) => nameKey));
    },

    claim: (link, claim, now) =>
      withGuest(link.accountId, async (tx) => {
        await replaceLink(tx, link, claim, now);
        return 'ok' as const;
      }),

    async reclaim(link, now) {
      const result = await withGuest(link.accountId, async (tx) => {
        const [living] = await tx
          .select({
            email: emailVerificationToken.claimEmail,
            passwordHash: emailVerificationToken.claimPasswordHash,
          })
          .from(emailVerificationToken)
          .where(and(eq(emailVerificationToken.accountId, link.accountId), livingClaim(now)))
          .limit(1);
        // `livingClaim` has both columns (`email_verification_token_claim_ck`).
        if (!living?.email || !living.passwordHash)
          return { ok: false, reason: 'no_claim' } as const;
        const { email, passwordHash } = living;
        await replaceLink(tx, link, { email, passwordHash }, now);
        return { ok: true, email } as const;
      });
      return result === 'not_a_guest' ? { ok: false, reason: result } : result;
    },

    async pendingClaim(accountId, now) {
      if (!isUuid(accountId)) return null;
      const [row] = await db
        .select({ email: emailVerificationToken.claimEmail })
        .from(emailVerificationToken)
        .where(and(eq(emailVerificationToken.accountId, accountId), livingClaim(now)))
        .limit(1);
      return row?.email ?? null;
    },

    async turn(accountId, claim, now) {
      try {
        return await withGuest(accountId, async (tx) =>
          (await turnGuest(tx, accountId, claim, now)) ? 'turned' : 'not_a_guest',
        );
      } catch (error) {
        if (isUniqueViolation(error, EMAIL_UNIQUE_INDEX)) return 'email_taken';
        throw error;
      }
    },

    async countKept() {
      const [row] = await db.select({ kept: count() }).from(account).where(isGuest);
      return row?.kept ?? 0;
    },

    async countToday(now) {
      const [row] = await db
        .select({ today: count() })
        .from(account)
        .where(and(isGuest, gt(account.createdAt, before(now, GUEST_LIMITS.dayMs))));
      return row?.today ?? 0;
    },

    removable: (rule, limit) =>
      db
        .select({ accountId: account.id, characterId: character.id })
        .from(account)
        // A guest has exactly one.
        .leftJoin(character, and(eq(character.accountId, account.id), isNull(character.deletedAt)))
        .where(mayGo(db, rule))
        .orderBy(asc(account.createdAt), asc(account.id))
        .limit(limit),

    async remove(accountId, rule) {
      if (!isUuid(accountId)) return false;
      return db.transaction(async (tx) => {
        const itself = and(eq(account.id, accountId), isGuest);
        const [locked] = await tx
          .select({ id: account.id })
          .from(account)
          .where(itself)
          .for('update');
        if (!locked) return false;
        // A statement of its own: it sees what whoever held the lock before has committed (a claim, a turn, a report).
        const deleted = await tx
          .delete(account)
          .where(and(itself, mayGo(tx, rule)))
          .returning({ id: account.id });
        return deleted.length > 0;
      });
    },

    async forgetClaims(olderThan) {
      const result = await db
        .delete(emailVerificationToken)
        .where(
          and(
            isNotNull(emailVerificationToken.claimEmail),
            lt(emailVerificationToken.expiresAt, olderThan),
          ),
        );
      return result.rowCount ?? 0;
    },
  };
}
