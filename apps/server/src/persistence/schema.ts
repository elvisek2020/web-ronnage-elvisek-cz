/**
 * Database schema (PRD §8). Tables with mutable state carry `version` for optimistic locking:
 * every UPDATE must `SET version = version + 1 WHERE id = ? AND version = ?`.
 * After editing this file run `pnpm db:generate` and commit the new migration in drizzle/.
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const account = pgTable(
  'account',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    bannedUntil: timestamp('banned_until', { withTimezone: true }),
    /**
     * M4.1 (ADR 0011): when the e-mail was confirmed; null = unverified. Accounts created before
     * M4.1 start unverified too (the migration adds the column without a default).
     */
    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
    version: integer('version').notNull().default(1),
  },
  (table) => [uniqueIndex('account_email_lower_uq').on(sql`lower(${table.email})`)],
);

/**
 * One-time e-mail verification tokens (M4.1, ADR 0011). Only the SHA-256 hex of the token (32
 * random bytes, base64url) is stored. Issuing a token deletes the account's unused (and expired)
 * tokens, so only the newest link works; using one sets `used_at`, confirms the account and deletes
 * the account's other unused tokens. Used rows stay so a second click answers `already_verified`.
 * Rows are only inserted, marked used once (guarded by `used_at IS NULL`) or deleted: no `version`.
 */
export const emailVerificationToken = pgTable(
  'email_verification_token',
  {
    tokenHash: text('token_hash').primaryKey(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
  },
  (table) => [
    index('email_verification_token_account_id_idx').on(table.accountId),
    index('email_verification_token_expires_at_idx').on(table.expiresAt),
  ],
);

/**
 * Refresh-token sessions (ADR 0005). Only a SHA-256 hash (hex) of the opaque token is stored.
 * Rotation marks the presented row `rotated_at` and inserts its successor with the same
 * `family_id`; rotated rows are kept until `expires_at` so a replayed old token is detected
 * (reuse => every row of the family gets `revoked_at`). Rows are never updated otherwise, so
 * there is no `version` column: the rotation UPDATE is guarded by `WHERE rotated_at IS NULL`.
 */
export const session = pgTable(
  'session',
  {
    tokenHash: text('token_hash').primaryKey(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'cascade' }),
    /** All tokens descending from one login share the family (logout/reuse revokes it). */
    familyId: uuid('family_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /** Set when this token was exchanged for a successor (it must never be accepted again). */
    rotatedAt: timestamp('rotated_at', { withTimezone: true }),
    /** Set on logout or detected reuse, for every row of the family. */
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (table) => [
    index('session_account_id_idx').on(table.accountId),
    index('session_family_id_idx').on(table.familyId),
    index('session_expires_at_idx').on(table.expiresAt),
  ],
);

/**
 * Player characters (PRD §8). Position/HP are saved on leave, periodically and at shutdown with
 * optimistic locking on `version`. `name_key` = `characterNameKey(name)` from @ronnage/shared
 * (NFC + Czech lower case) carries the case-insensitive uniqueness; computing it in JS keeps it
 * independent of the database collation.
 */
export const character = pgTable(
  'character',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    nameKey: text('name_key').notNull(),
    classId: text('class_id').notNull(),
    level: integer('level').notNull().default(1),
    xp: bigint('xp', { mode: 'number' }).notNull().default(0),
    sp: bigint('sp', { mode: 'number' }).notNull().default(0),
    zoneId: text('zone_id').notNull(),
    x: doublePrecision('x').notNull(),
    z: doublePrecision('z').notNull(),
    /** Radians, three.js convention (0 faces +Z). */
    heading: doublePrecision('heading').notNull().default(0),
    hp: integer('hp').notNull(),
    mp: integer('mp').notNull(),
    karma: integer('karma').notNull().default(0),
    pkCount: integer('pk_count').notNull().default(0),
    /**
     * M4.3 (ADR 0015): chosen appearance, `slot id -> option id` of content/appearance.yaml, stored
     * resolved at creation. Characters created before M4.3 have `{}`: readers resolve it to the
     * class defaults (`resolveAppearance` in @ronnage/shared), no backfill. Immutable in M4.3 (the
     * save path never writes it).
     */
    appearance: jsonb('appearance').$type<Record<string, string>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    /** Last time the character left the world (null = never played). */
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    version: integer('version').notNull().default(1),
  },
  (table) => [
    uniqueIndex('character_name_key_uq').on(table.nameKey),
    index('character_account_id_idx').on(table.accountId),
  ],
);

export type Account = typeof account.$inferSelect;
export type NewAccount = typeof account.$inferInsert;
export type EmailVerificationToken = typeof emailVerificationToken.$inferSelect;
export type NewEmailVerificationToken = typeof emailVerificationToken.$inferInsert;
export type Session = typeof session.$inferSelect;
export type NewSession = typeof session.$inferInsert;
export type Character = typeof character.$inferSelect;
export type NewCharacter = typeof character.$inferInsert;
