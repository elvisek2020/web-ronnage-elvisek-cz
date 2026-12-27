import { eq, sql } from 'drizzle-orm';
import type { AccountRecord, AccountRepository } from '../auth/types';
import type { Db } from './db';
import { isUniqueViolation, isUuid } from './pg-errors';
import { account, type Account } from './schema';

export const EMAIL_UNIQUE_INDEX = 'account_email_lower_uq';

export function toAccountRecord(row: Account): AccountRecord {
  return {
    id: row.id,
    email: row.email,
    passwordHash: row.passwordHash,
    bannedUntil: row.bannedUntil,
    createdAt: row.createdAt,
    emailVerifiedAt: row.emailVerifiedAt,
    credentialsEpoch: row.credentialsEpoch,
    kind: row.kind,
  };
}

/** Drizzle implementation of AccountRepository (e-mails are stored normalised). */
export function createAccountRepository(db: Db): AccountRepository {
  return {
    async findByEmail(normalizedEmail) {
      // `lower(email)` matches the unique expression index account_email_lower_uq.
      const [row] = await db
        .select()
        .from(account)
        .where(sql`lower(${account.email}) = ${normalizedEmail}`)
        .limit(1);
      return row ? toAccountRecord(row) : null;
    },

    async findById(id) {
      if (!isUuid(id)) return null;
      const [row] = await db.select().from(account).where(eq(account.id, id)).limit(1);
      return row ? toAccountRecord(row) : null;
    },

    async create(input) {
      try {
        const [row] = await db
          .insert(account)
          .values({ email: input.email, passwordHash: input.passwordHash })
          .returning();
        if (!row) throw new Error('account insert returned no row');
        return { ok: true, account: toAccountRecord(row) };
      } catch (error) {
        if (isUniqueViolation(error, EMAIL_UNIQUE_INDEX))
          return { ok: false, reason: 'email_taken' };
        throw error;
      }
    },
  };
}
