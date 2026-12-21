/**
 * Database schema (PRD §8). Tables with mutable state carry `version` for optimistic locking:
 * every UPDATE must `SET version = version + 1 WHERE id = ? AND version = ?`.
 * After editing this file run `pnpm db:generate` and commit the new migration in drizzle/.
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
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
    /**
     * P1 (ADR 0018): bumped by every password change (reset). Each session row copies the value
     * the login read before verifying the password; refresh rejects a session whose epoch differs,
     * so a login or rotation racing a reset can never outlive it. Not bumped by e-mail
     * verification (unlike `version`).
     */
    credentialsEpoch: integer('credentials_epoch').notNull().default(0),
    /**
     * M4.7 (ADR 0024): `player | gm | admin`. Changed only by the operator CLI (`moderation role`);
     * the zone room re-reads it from the DB on every GM command.
     */
    role: text('role').$type<AccountRole>().notNull().default('player'),
    version: integer('version').notNull().default(1),
  },
  (table) => [
    uniqueIndex('account_email_lower_uq').on(sql`lower(${table.email})`),
    check('account_role_ck', sql`${table.role} in ('player', 'gm', 'admin')`),
  ],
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
    /**
     * P1: `account.credentials_epoch` when the family's login checked the password (successors
     * copy it). Refresh revokes the family when it no longer equals the account's epoch.
     */
    credentialsEpoch: integer('credentials_epoch').notNull().default(0),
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

/**
 * One-time password reset tokens (P1, ADR 0018). Same lifecycle as `email_verification_token`:
 * only the SHA-256 hex of the token (32 random bytes, base64url) is stored; issuing deletes the
 * account's unused and expired tokens (newest link wins); using one sets `used_at`, changes the
 * password, revokes every session of the account and deletes its other unused tokens. Used rows
 * stay until the housekeeping job removes them (a second click answers `reset_token_invalid`).
 */
export const passwordResetToken = pgTable(
  'password_reset_token',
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
    index('password_reset_token_account_id_idx').on(table.accountId),
    index('password_reset_token_expires_at_idx').on(table.expiresAt),
  ],
);

/** Lifecycle of a bug report (changed by the operator CLI `reports`). */
export const BUG_REPORT_STATUSES = ['new', 'seen', 'resolved'] as const;
export type BugReportStatus = (typeof BUG_REPORT_STATUSES)[number];

/**
 * In-game bug reports (P1, ADR 0019). Technical context only: the account id is the only personal
 * datum (no IP, no e-mail); texts are redacted (`redactDiagnosticText`) before insert. Rows older
 * than BUG_REPORT_RETENTION_DAYS (default 90) are deleted by the server's housekeeping job.
 * `status` is mutable, hence `version`.
 */
export const bugReport = pgTable(
  'bug_report',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'cascade' }),
    /** Only when it belonged to the account at report time; null outside the world. */
    characterId: uuid('character_id').references(() => character.id, { onDelete: 'set null' }),
    /** `BUG_REPORT_CATEGORIES` of @ronnage/protocol, null = not chosen. */
    category: text('category'),
    description: text('description').notNull(),
    clientVersion: text('client_version').notNull(),
    serverVersion: text('server_version').notNull(),
    zoneId: text('zone_id'),
    posX: doublePrecision('pos_x'),
    posZ: doublePrecision('pos_z'),
    /** Truncated `User-Agent` request header. */
    userAgent: text('user_agent'),
    viewportWidth: integer('viewport_width'),
    viewportHeight: integer('viewport_height'),
    /** `ClientErrorEntry[]` (newest last, redacted). */
    clientErrors: jsonb('client_errors')
      .$type<{ atMs: number; kind: string; message: string; source?: string }[]>()
      .notNull()
      .default([]),
    status: text('status').$type<BugReportStatus>().notNull().default('new'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** Last status change (null = never changed). */
    statusChangedAt: timestamp('status_changed_at', { withTimezone: true }),
    version: integer('version').notNull().default(1),
  },
  (table) => [
    index('bug_report_created_at_idx').on(table.createdAt),
    index('bug_report_status_created_at_idx').on(table.status, table.createdAt),
    index('bug_report_account_id_idx').on(table.accountId),
    check('bug_report_status_ck', sql`${table.status} in ('new', 'seen', 'resolved')`),
  ],
);

/** M4.7 (ADR 0024): roles of `account.role` (same values as `ACCOUNT_ROLES` in @ronnage/protocol). */
export type AccountRole = 'player' | 'gm' | 'admin';

/**
 * Per-account block list (M4.7, ADR 0023 §5): `account_id` does not see chat lines, bubbles or
 * whispers of any character of `blocked_account_id`. `blocked_name` is the character name used
 * when blocking (display in the list), `blocked_name_key` its `characterNameKey` (unblock by name
 * even after the target renamed or went offline). At most `moderation.blocks.max_per_account`
 * rows per account (checked in the insert transaction). Rows are inserted or deleted only.
 */
export const accountBlock = pgTable(
  'account_block',
  {
    accountId: uuid('account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'cascade' }),
    blockedAccountId: uuid('blocked_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'cascade' }),
    blockedName: text('blocked_name').notNull(),
    blockedNameKey: text('blocked_name_key').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.accountId, table.blockedAccountId] }),
    index('account_block_blocked_account_id_idx').on(table.blockedAccountId),
    check('account_block_not_self_ck', sql`${table.accountId} <> ${table.blockedAccountId}`),
  ],
);

/** M4.7: kinds of `account_sanction`. */
export const SANCTION_KINDS = ['mute', 'ban'] as const;
export type SanctionKind = (typeof SANCTION_KINDS)[number];

/**
 * Mutes and bans (M4.7, ADR 0024 §4). A sanction is active while `revoked_at IS NULL AND
 * (expires_at IS NULL OR expires_at > now)`; `expires_at` null = permanent. A ban additionally
 * sets `account.banned_until` (the value login, refresh and the zone join check), so the history
 * lives here and the hot check stays one column. `revoked_*` is the only update (hence `version`).
 */
export const accountSanction = pgTable(
  'account_sanction',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<SanctionKind>().notNull(),
    reason: text('reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    /** GM account that issued it; null = operator CLI. */
    createdByAccountId: uuid('created_by_account_id').references(() => account.id, {
      onDelete: 'set null',
    }),
    /** `gm:<character name>` or `cli[:<operator>]`. */
    createdByLabel: text('created_by_label').notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedByLabel: text('revoked_by_label'),
    version: integer('version').notNull().default(1),
  },
  (table) => [
    index('account_sanction_account_id_kind_idx').on(table.accountId, table.kind),
    check('account_sanction_kind_ck', sql`${table.kind} in ('mute', 'ban')`),
  ],
);

/** M4.7: lifecycle of a player report (changed by the operator CLI `moderation reports resolve`). */
export const PLAYER_REPORT_STATUSES = ['new', 'actioned', 'dismissed'] as const;
export type PlayerReportStatus = (typeof PLAYER_REPORT_STATUSES)[number];

/** One chat line attached to a report (from the zone's in-memory ring buffer). */
export interface PlayerReportContextLine {
  /** Epoch ms. */
  ts: number;
  channel: 'say' | 'zone' | 'whisper';
  /** Sender character name. */
  from: string;
  /** Whisper recipient (always the reporter: whispers to others are never attached). */
  to?: string;
  text: string;
}

/**
 * Player reports (M4.7, ADR 0023 §6). `context` = the target's last chat lines (say, zone, and
 * whispers between target and reporter only) at report time; the chat itself is never stored.
 * Resolved reports older than PLAYER_REPORT_RETENTION_DAYS are deleted by housekeeping.
 */
export const playerReport = pgTable(
  'player_report',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    reporterAccountId: uuid('reporter_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'cascade' }),
    reporterCharacterId: uuid('reporter_character_id').references(() => character.id, {
      onDelete: 'set null',
    }),
    targetAccountId: uuid('target_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'cascade' }),
    targetCharacterId: uuid('target_character_id').references(() => character.id, {
      onDelete: 'set null',
    }),
    /** Character name at report time (the character may be renamed or deleted later). */
    targetName: text('target_name').notNull(),
    /** `REPORT_CATEGORIES` of @ronnage/protocol. */
    category: text('category').notNull(),
    note: text('note'),
    zoneId: text('zone_id'),
    context: jsonb('context').$type<PlayerReportContextLine[]>().notNull().default([]),
    status: text('status').$type<PlayerReportStatus>().notNull().default('new'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    /** Operator label (`cli[:<operator>]`). */
    resolvedBy: text('resolved_by'),
    resolutionNote: text('resolution_note'),
    version: integer('version').notNull().default(1),
  },
  (table) => [
    index('player_report_status_created_at_idx').on(table.status, table.createdAt),
    index('player_report_target_account_id_idx').on(table.targetAccountId),
    index('player_report_reporter_created_at_idx').on(table.reporterAccountId, table.createdAt),
    check('player_report_status_ck', sql`${table.status} in ('new', 'actioned', 'dismissed')`),
    check(
      'player_report_category_ck',
      sql`${table.category} in ('spam', 'harassment', 'hate', 'cheating', 'name', 'other')`,
    ),
  ],
);

/**
 * Append-only audit of every GM command (game) and every mutating operator command (CLI), M4.7
 * ADR 0024 §5. A trigger in migration 0006 rejects UPDATE and DELETE, so the application can never
 * change or remove a row (only a database superuser dropping the trigger could). No foreign keys:
 * an account deletion must not touch (or be blocked by) its audit trail; labels keep the names.
 */
export const gmAudit = pgTable(
  'gm_audit',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** `game` (gm_command) or `cli` (operator). */
    source: text('source').$type<'game' | 'cli'>().notNull(),
    actorAccountId: uuid('actor_account_id'),
    /** GM character name, or `cli[:<operator>]`. */
    actorLabel: text('actor_label').notNull(),
    /** Role read from the DB for the check (null for the CLI). */
    actorRole: text('actor_role').$type<AccountRole>(),
    /** GM command (`kick`, `mute`, …) or CLI command (`ban`, `role`, `reports_resolve`, …). */
    command: text('command').notNull(),
    targetAccountId: uuid('target_account_id'),
    targetLabel: text('target_label'),
    params: jsonb('params').$type<Record<string, unknown>>().notNull().default({}),
    /** `ok` or the failure reason (`protected`, `not_found`, `teleport_failed`, `error`, …). */
    result: text('result').notNull(),
    /** True when the command changed something (false for refusals). */
    applied: boolean('applied').notNull().default(false),
  },
  (table) => [
    index('gm_audit_created_at_idx').on(table.createdAt),
    index('gm_audit_actor_account_id_idx').on(table.actorAccountId),
    index('gm_audit_target_account_id_idx').on(table.targetAccountId),
    check('gm_audit_source_ck', sql`${table.source} in ('game', 'cli')`),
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
export type PasswordResetToken = typeof passwordResetToken.$inferSelect;
export type NewPasswordResetToken = typeof passwordResetToken.$inferInsert;
export type BugReport = typeof bugReport.$inferSelect;
export type NewBugReport = typeof bugReport.$inferInsert;
export type AccountBlock = typeof accountBlock.$inferSelect;
export type AccountSanction = typeof accountSanction.$inferSelect;
export type PlayerReport = typeof playerReport.$inferSelect;
export type GmAudit = typeof gmAudit.$inferSelect;
