/**
 * Database schema (PRD §8). Tables with mutable state carry `version` for optimistic locking:
 * every UPDATE must `SET version = version + 1 WHERE id = ? AND version = ?`.
 * After editing this file run `pnpm db:generate` and commit the new migration in drizzle/.
 */
import { sql } from 'drizzle-orm';
import { index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

export const account = pgTable(
  'account',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    bannedUntil: timestamp('banned_until', { withTimezone: true }),
    version: integer('version').notNull().default(1),
  },
  (table) => [uniqueIndex('account_email_lower_uq').on(sql`lower(${table.email})`)],
);

/**
 * Login sessions. Rows are immutable (rotation inserts a new row and deletes the old one), so
 * there is no `version`. Only a SHA-256 hash of the opaque session token is stored.
 */
export const session = pgTable(
  'session',
  {
    tokenHash: text('token_hash').primaryKey(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    index('session_account_id_idx').on(table.accountId),
    index('session_expires_at_idx').on(table.expiresAt),
  ],
);

export type Account = typeof account.$inferSelect;
export type NewAccount = typeof account.$inferInsert;
export type Session = typeof session.$inferSelect;
export type NewSession = typeof session.$inferInsert;
