/**
 * Database schema (PRD §8). Tables with mutable state carry `version` for optimistic locking:
 * every UPDATE must `SET version = version + 1 WHERE id = ? AND version = ?`.
 * After editing this file run `pnpm db:generate` and commit the new migration in drizzle/.
 */
import type {
  BotsHours,
  BotsLoadOutcome,
  BotsLoadStep,
  BugReportView,
  EquipSlotName,
  EventKind,
  EventOutcome,
  MaintenanceReason,
} from '@ronnage/protocol';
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
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { StoredQuestProgress } from '../characters/quests';
import type { CharacterAnswer } from '../characters/types';

/** Who plays the characters of an account: `bot` M4.19 (ADR 0064), `guest` G1 (ADR 0098): a person without an e-mail and a password. */
export type AccountKind = 'player' | 'bot' | 'guest';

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
    /**
     * M4.19 (ADR 0064): `player`, or `bot` for an account the server made for one of its own bots.
     * Never changes, but for a `guest` (G1, ADR 0098) who confirms an e-mail and is a `player` from then on. The checks below keep a bot and a
     * guest without a password and without a staff role even when the code has a mistake. The e-mail of a guest is a placeholder
     * (`guestEmail`).
     */
    kind: text('kind').$type<AccountKind>().notNull().default('player'),
    version: integer('version').notNull().default(1),
  },
  (table) => [
    uniqueIndex('account_email_lower_uq').on(sql`lower(${table.email})`),
    check('account_role_ck', sql`${table.role} in ('player', 'gm', 'admin')`),
    check('account_kind_ck', sql`${table.kind} in ('player', 'bot', 'guest')`),
    // `!` is no argon2 hash (`BOT_PASSWORD_HASH`): nothing verifies against it.
    check(
      'account_bot_ck',
      sql`${table.kind} <> 'bot' or (${table.role} = 'player' and ${table.passwordHash} = '!')`,
    ),
    // `GUEST_PASSWORD_HASH`. Whoever confirms an e-mail is no guest any more, in the same statement.
    check(
      'account_guest_ck',
      sql`${table.kind} <> 'guest' or (${table.role} = 'player' and ${table.passwordHash} = '!' and ${table.emailVerifiedAt} is null)`,
    ),
    index('account_guest_created_at_idx')
      .on(table.createdAt)
      .where(sql`${table.kind} = 'guest'`),
  ],
);

/**
 * One-time e-mail verification tokens (M4.1, ADR 0011). Only the SHA-256 hex of the token (32
 * random bytes, base64url) is stored. Issuing a token deletes the account's unused (and expired)
 * tokens, so only the newest link works; using one sets `used_at`, confirms the account and deletes
 * the account's other unused tokens. Used rows stay so a second click answers `already_verified`.
 * Rows are only inserted, marked used once (guarded by `used_at IS NULL`) or deleted: no `version`.
 * G1 (ADR 0098): the link of a guest carries what it confirms, the address and the password hash he asked for (`claim_*`). Using it empties
 * both, and `GuestRepository.forgetClaims` deletes the ones nobody used.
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
    claimEmail: text('claim_email'),
    claimPasswordHash: text('claim_password_hash'),
  },
  (table) => [
    index('email_verification_token_account_id_idx').on(table.accountId),
    index('email_verification_token_expires_at_idx').on(table.expiresAt),
    check(
      'email_verification_token_claim_ck',
      sql`(${table.claimEmail} is null) = (${table.claimPasswordHash} is null)`,
    ),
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
    /**
     * M5 (ADR 0027): currency balance. Changed ONLY by the InventoryService transaction (with
     * `item_ledger` rows), never by `saveState`; guarded by `inventory_version`, not `version`.
     */
    currency: bigint('currency', { mode: 'number' }).notNull().default(0),
    /**
     * M5: +1 per committed inventory transaction (the sim's `Inventory.revision`). The service
     * locks the character row (`SELECT … FOR UPDATE`) and refuses a mutation planned against
     * another value (`conflict`). Independent of `version` (position/HP saves never conflict with
     * inventory changes).
     */
    inventoryVersion: integer('inventory_version').notNull().default(0),
    /** M5: when the class starter kit was granted (null = not yet; granted on the first load). */
    starterKitAt: timestamp('starter_kit_at', { withTimezone: true }),
    /**
     * R2.1 (migration 0019_r2_hotbar_pages): how many skills of the class list the stored action bar was offered. The
     * default is `FIRST_SKILLS` of @ronnage/shared (a test compares them): those lie on every default bar. Written only
     * with the bar.
     */
    skillsOffered: smallint('skills_offered').notNull().default(5),
    /**
     * R3 (ADR 0093, migration 0021_r3_answers): the answer to „Až se setmí, co uděláš?“ (`stay` | `go`, null = none yet) and how many of its
     * ranks are learned: three buttons, then three rules (P6, migration 0025_p6_ranks). Written only by `saveState`, together with the skill points a button cost.
     */
    answer: text('answer').$type<CharacterAnswer>(),
    answerRank: smallint('answer_rank').notNull().default(0),
    version: integer('version').notNull().default(1),
    /**
     * M4.11 (ADR 0042, migration 0013_m4_11_character_delete): soft delete. Null = live. A deleted
     * character vanishes from the list, joins and the per-account limit, and its name becomes free
     * again; its items, ledger rows and history stay.
     */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    // M4.11: the normalised name (`characterNameKey`) is unique among LIVE characters only.
    uniqueIndex('character_name_key_live_uq')
      .on(table.nameKey)
      .where(sql`${table.deletedAt} IS NULL`),
    index('character_account_id_idx').on(table.accountId),
    check('character_currency_ck', sql`${table.currency} >= 0`),
    // R3: no rank without an answer, no answer without its first button.
    check('character_answer_ck', sql`${table.answer} in ('stay', 'go')`),
    check(
      'character_answer_rank_ck',
      sql`${table.answerRank} between 0 and 6 and (${table.answer} is null) = (${table.answerRank} = 0)`,
    ),
  ],
);

/** M5: the ledger reasons (= `INVENTORY_REASONS` of @ronnage/protocol). */
export const LEDGER_REASONS = [
  'loot',
  'equip',
  'unequip',
  'move',
  'destroy',
  'use',
  'gm_grant',
  'starter_kit',
  // M5.1 (ADR 0033, migration 0010_m5_1_events).
  'event_reward',
  // M6 (ADR 0050, migration 0014_m6_shop); `quest_reward` is a hand-in of M6.1 (ADR 0051).
  'shop_buy',
  'shop_sell',
  'shop_buyback',
  'quest_reward',
  // M6.5 (ADR 0083, migration 0018_m6_5_chests): between a bag and a chest, and inside a chest.
  'chest_put',
  'chest_take',
  'chest_move',
  // V3 (ADR 0097, migration 0023_v3_buckles): a step of a buckle.
  'temper',
] as const;
export type LedgerReason = (typeof LEDGER_REASONS)[number];

/** M5: ledger row kinds (= `LEDGER_OPS` of @ronnage/shared). */
export const LEDGER_ROW_OPS = ['create', 'delete', 'qty', 'move', 'currency'] as const;
export type LedgerRowOp = (typeof LEDGER_ROW_OPS)[number];

/**
 * M6.5 (ADR 0083): a chest, of ONE character (`character_id`, only its own) or of an account
 * (`account_id`, shared by all its characters). Created at the first opening. `revision` +1 per committed
 * change = the guard of a move planned on an older picture. Money lies only in a shared chest. Lock
 * order for ever: `character` row, then ONE `item_chest` row; a move never touches the account row.
 */
export const itemChest = pgTable(
  'item_chest',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    characterId: uuid('character_id').references(() => character.id, { onDelete: 'cascade' }),
    accountId: uuid('account_id').references(() => account.id, { onDelete: 'cascade' }),
    revision: integer('revision').notNull().default(0),
    currency: bigint('currency', { mode: 'number' }).notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('item_chest_character_id_uq').on(table.characterId),
    unique('item_chest_account_id_uq').on(table.accountId),
    check('item_chest_owner_ck', sql`num_nonnulls(${table.characterId}, ${table.accountId}) = 1`),
    check(
      'item_chest_currency_ck',
      sql`${table.currency} >= 0 and (${table.accountId} is not null or ${table.currency} = 0)`,
    ),
  ],
);

/**
 * M5 (ADR 0027): one item stack of a character in a bag place (`bag:<n>`) or on the paper doll
 * (`equip:<slot>`), slot key format of @ronnage/shared, or (M6.5) in a place `chest:<n>` of a chest;
 * exactly one of `character_id` and `chest_id` is set, and a thing that changes hands keeps its row and
 * id. Written ONLY by the InventoryService inside its transaction, which holds the lock of the
 * character row (and of the chest), so rows need no `version` (the character's `inventory_version` and
 * the chest's `revision` are the optimistic guards). `tmp:<id>` slots exist only inside a transaction
 * (swaps under the unique index). Destroyed stacks are deleted; `item_ledger` keeps their history.
 */
export const itemInstance = pgTable(
  'item_instance',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    characterId: uuid('character_id').references(() => character.id, { onDelete: 'cascade' }),
    /** M6.5: the chest it lies in; null = a character has it. */
    chestId: uuid('chest_id').references(() => itemChest.id, { onDelete: 'cascade' }),
    /** Content id (`item.oak_cudgel`). */
    itemId: text('item_id').notNull(),
    qty: integer('qty').notNull(),
    slot: text('slot').notNull(),
    /** Ledger reason of the transaction that created the stack. */
    createdReason: text('created_reason').$type<LedgerReason>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('item_instance_character_slot_uq').on(table.characterId, table.slot),
    uniqueIndex('item_instance_chest_slot_uq')
      .on(table.chestId, table.slot)
      .where(sql`${table.chestId} is not null`),
    check('item_instance_qty_ck', sql`${table.qty} >= 1`),
    check(
      'item_instance_slot_ck',
      sql`${table.slot} ~ '^(bag:(0|[1-9][0-9]?)|equip:(right_hand|left_hand|head|chest|legs|hands|feet)|chest:(0|[1-9][0-9]?)|tmp:.+)$'`,
    ),
    check(
      'item_instance_owner_ck',
      sql`(${table.characterId} is not null and ${table.chestId} is null and ${table.slot} !~ '^chest:') or (${table.characterId} is null and ${table.chestId} is not null and ${table.slot} ~ '^(chest|tmp):')`,
    ),
  ],
);

/**
 * M5 (ADR 0027): append-only audit of every item and currency movement. One InventoryService
 * transaction = one `tx_id` with one row per `LedgerEntry` (@ronnage/shared `applyInventoryOps`).
 * Per character and item the sum of `qty_delta` equals the quantity held, the sum of
 * `currency_delta` equals `character.currency` (DB test + `inventory verify` CLI). M6.5: a row with
 * `chest_id` belongs to the side of that chest, so EVERY sum of a character needs `chest_id is null`;
 * per chest the sums equal what lies in it, and the rows of one `chest_*` transaction add up to zero.
 * `character_id` is always who did it. A trigger in
 * migration 0007 rejects UPDATE, DELETE and TRUNCATE. No foreign keys (the audit outlives
 * characters and items).
 */
export const itemLedger = pgTable(
  'item_ledger',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    txId: uuid('tx_id').notNull(),
    characterId: uuid('character_id').notNull(),
    reason: text('reason').$type<LedgerReason>().notNull(),
    op: text('op').$type<LedgerRowOp>().notNull(),
    instanceId: uuid('instance_id'),
    itemId: text('item_id'),
    qtyDelta: integer('qty_delta').notNull().default(0),
    currencyDelta: bigint('currency_delta', { mode: 'number' }).notNull().default(0),
    fromSlot: text('from_slot'),
    toSlot: text('to_slot'),
    /** Loot key (`<room instance>:<drop entity>`), `gm:<audit id>`, … (null when none). */
    sourceRef: text('source_ref'),
    /** M6.5: the row belongs to the side of this chest; null = to the character. */
    chestId: uuid('chest_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('item_ledger_character_id_id_idx').on(table.characterId, table.id),
    index('item_ledger_tx_id_idx').on(table.txId),
    index('item_ledger_created_at_idx').on(table.createdAt),
    index('item_ledger_chest_id_id_idx')
      .on(table.chestId, table.id)
      .where(sql`${table.chestId} is not null`),
    check(
      'item_ledger_reason_ck',
      sql`${table.reason} in ('loot', 'equip', 'unequip', 'move', 'destroy', 'use', 'gm_grant', 'starter_kit', 'event_reward', 'shop_buy', 'shop_sell', 'shop_buyback', 'quest_reward', 'chest_put', 'chest_take', 'chest_move', 'temper')`,
    ),
    check('item_ledger_op_ck', sql`${table.op} in ('create', 'delete', 'qty', 'move', 'currency')`),
  ],
);

/**
 * V3 (ADR 0097): the buckle of one place of a character, no row = none. Written ONLY by the InventoryService, in the transaction that takes the gold and the
 * grains (ledger reason `temper`, `source_ref` = `buckle:<slot>:<step>`) under the lock of the character row, always exactly one step up; so
 * `character.inventory_version` is its guard as well.
 */
export const characterBuckle = pgTable(
  'character_buckle',
  {
    characterId: uuid('character_id')
      .notNull()
      .references(() => character.id, { onDelete: 'cascade' }),
    slot: text('slot').$type<EquipSlotName>().notNull(),
    step: smallint('step').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.characterId, table.slot] }),
    check(
      'character_buckle_slot_ck',
      sql`${table.slot} in ('right_hand', 'left_hand', 'head', 'chest', 'legs', 'hands', 'feet')`,
    ),
    // = BUCKLE_WIRE_LIMITS.maxSteps of @ronnage/protocol.
    check('character_buckle_step_ck', sql`${table.step} between 1 and 9`),
  ],
);

/**
 * M5 (ADR 0028): one row per ground drop ever picked up, inserted in the pickup transaction; the
 * primary key makes a second pickup of the same drop fail (`already_claimed`) even if two
 * transactions race. `loot_key` = `<room instance uuid>:<drop entity id>` (unique across restarts).
 * Rows older than LOOT_CLAIM_RETENTION_DAYS are deleted by housekeeping.
 */
export const lootClaim = pgTable(
  'loot_claim',
  {
    lootKey: text('loot_key').primaryKey(),
    characterId: uuid('character_id').notNull(),
    txId: uuid('tx_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('loot_claim_created_at_idx').on(table.createdAt)],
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
    /** M4.16: text of the performance monitor (redacted), null = it was off. */
    performance: text('performance'),
    /** Level and class of the character as last saved at report time (its own row goes on), null without one. */
    characterLevel: integer('character_level'),
    characterClass: text('character_class'),
    /** What the player saw, in numbers (`BugReportView`); null = an older client, or nothing was drawn. */
    view: jsonb('view').$type<BugReportView>(),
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

/**
 * P1.2 (ADR 0026, docs/milestones/P1.2.md §4.1): announced maintenance windows. The operator CLI
 * (`maintenance announce|cancel`) writes rows, the server polls the open one every
 * MAINTENANCE_POLL_INTERVAL_S. At most one window is open (neither cancelled nor completed), enforced
 * by the partial unique index. Rows are kept as history (tiny table, no retention).
 */
export const maintenanceWindow = pgTable(
  'maintenance_window',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** When the server stops accepting joins, saves everyone and closes the connections. */
    shutdownAt: timestamp('shutdown_at', { withTimezone: true }).notNull(),
    /** `MAINTENANCE_REASONS` of @ronnage/protocol, or null (no reason line). */
    reason: text('reason').$type<MaintenanceReason>(),
    announcedAt: timestamp('announced_at', { withTimezone: true }).notNull().defaultNow(),
    /** Operator label (`cli[:<operator>]`), like `gm_audit.actor_label`. */
    announcedBy: text('announced_by').notNull(),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: text('cancelled_by'),
    /** Set by the first server process that starts after `shutdown_at` (the maintenance is over). */
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('maintenance_window_one_open_idx')
      .on(sql`(true)`)
      .where(sql`${table.cancelledAt} IS NULL AND ${table.completedAt} IS NULL`),
    index('maintenance_window_announced_at_idx').on(table.announcedAt),
    check(
      'maintenance_window_reason_ck',
      sql`${table.reason} IS NULL OR ${table.reason} in ('update', 'fix', 'database', 'hardware')`,
    ),
  ],
);

/**
 * P1.2 (ADR 0026, docs/milestones/P1.2.md §5.4): aggregated heat map of player positions. One row
 * per zone, UTC hour and 8 m cell (`TELEMETRY_HEAT_CELL_M`); `samples` = player samples taken every
 * TELEMETRY_SAMPLE_INTERVAL_S in that cell and hour. No account or character ids (pseudonymous by
 * construction). Upserted by the server (`samples = samples + excluded.samples`), deleted by the
 * housekeeping job after TELEMETRY_RETENTION_DAYS (90).
 */
export const telemetryHeat = pgTable(
  'telemetry_heat',
  {
    zoneId: text('zone_id').notNull(),
    /** Start of the UTC hour of the samples. */
    bucketStart: timestamp('bucket_start', { withTimezone: true }).notNull(),
    /** floor(x / 8), floor(z / 8) (0..127 x 0..191 on the 1024 x 1536 m zone). */
    cellX: smallint('cell_x').notNull(),
    cellZ: smallint('cell_z').notNull(),
    samples: integer('samples').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.zoneId, table.bucketStart, table.cellX, table.cellZ] }),
    index('telemetry_heat_bucket_start_idx').on(table.bucketStart),
    check('telemetry_heat_samples_ck', sql`${table.samples} > 0`),
  ],
);

/**
 * M7: kinds of hotbar rows (`empty` = a slot the player cleared on purpose). M4.10 (ADR 0036,
 * migration `0011_m4_10_hotbar_items`): `item` = a usable item template (`ref` = item id).
 */
export const HOTBAR_ENTRY_TYPES = ['action', 'skill', 'empty', 'item'] as const;
export type HotbarEntryType = (typeof HOTBAR_ENTRY_TYPES)[number];

/**
 * M7 (ADR 0032): the action bar of a character, one row per slot (0-based, slot 0 = key 1).
 * A character without rows has the default bar (`defaultBar` of @ronnage/shared; migration 0016 stored the older default
 * for the characters of that time). R2.1: 20 slots, two pages of ten. The first
 * `hotbar_set` writes every slot of the bar in one transaction (cleared slots as `empty` with
 * ref ''), so "default" and "cleared" stay distinguishable. `ref` = `attack`/`sit` for actions,
 * the skill id for skills, the item id for items (M4.10). Rows are replaced as a whole bar (delete + insert), never updated in
 * place, so there is no `version`. Deleted with the character.
 */
export const characterHotbar = pgTable(
  'character_hotbar',
  {
    characterId: uuid('character_id')
      .notNull()
      .references(() => character.id, { onDelete: 'cascade' }),
    slot: smallint('slot').notNull(),
    type: text('type').$type<HotbarEntryType>().notNull(),
    ref: text('ref').notNull().default(''),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.characterId, table.slot] }),
    check('character_hotbar_slot_ck', sql`${table.slot} >= 0 and ${table.slot} < 20`),
    check('character_hotbar_type_ck', sql`${table.type} in ('action', 'skill', 'empty', 'item')`),
  ],
);

/** M6.2: kinds of stored discoveries (`SIM_DISCOVERY_KINDS`); P1: `find` = what the ebb left, one a day by `discovered_at`. */
export const CHARACTER_DISCOVERY_KINDS = ['waystone', 'landmark', 'find'] as const;
export type CharacterDiscoveryKind = (typeof CHARACTER_DISCOVERY_KINDS)[number];

/**
 * M6.2 (ADR 0040, docs/milestones/M6.2.md §6.6): waystones and landmark areas a character has
 * discovered. Insert-only (`INSERT … ON CONFLICT DO NOTHING`), never updated; rows go with the
 * character (cascade). `known_by_default` stones are never stored. `ref_id` = content id inside the
 * zone (waystone id or area id, snake_case, <= 32 characters); `zone_id` keeps the ids unique per
 * zone once there are several zones (M6.3).
 */
export const characterDiscovery = pgTable(
  'character_discovery',
  {
    characterId: uuid('character_id')
      .notNull()
      .references(() => character.id, { onDelete: 'cascade' }),
    zoneId: text('zone_id').notNull(),
    kind: text('kind').$type<CharacterDiscoveryKind>().notNull(),
    refId: text('ref_id').notNull(),
    discoveredAt: timestamp('discovered_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.characterId, table.zoneId, table.kind, table.refId] }),
    check('character_discovery_kind_ck', sql`${table.kind} in ('waystone', 'landmark', 'find')`),
    check('character_discovery_ref_ck', sql`char_length(${table.refId}) between 1 and 32`),
  ],
);

/**
 * M6.1 (ADR 0051, docs/milestones/M6.1.md §7.1): running quests and contracts of a character. Written
 * behind by the room (`QuestRepository.saveActive`), deleted by the hand-in transaction or when the
 * player abandons the quest. Ids of quests that left the content stay and are ignored.
 */
export const characterQuest = pgTable(
  'character_quest',
  {
    characterId: uuid('character_id')
      .notNull()
      .references(() => character.id, { onDelete: 'cascade' }),
    /** `quest.*` or `contract.*`. */
    questId: text('quest_id').notNull(),
    /** Contracts: day of acceptance `YYYY-MM-DD`; quests: ''. */
    period: text('period').notNull().default(''),
    stage: smallint('stage').notNull().default(0),
    /** `encodeQuestProgress` (characters/quests.ts). */
    progress: jsonb('progress').$type<StoredQuestProgress>().notNull().default({}),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.characterId, table.questId] }),
    check('character_quest_id_ck', sql`char_length(${table.questId}) between 3 and 64`),
    check('character_quest_period_ck', sql`${table.period} ~ '^(|\\d{4}-\\d{2}-\\d{2})$'`),
    check('character_quest_stage_ck', sql`${table.stage} between 0 and 7`),
  ],
);

/**
 * M6.1: finished quests (`period` '') and contracts. Inserted only by the InventoryService together
 * with the reward: the primary key is what makes a completion happen once. `xp_applied` turns true in
 * the character save that contains the XP; an unpaid row is paid at the next join (ADR 0051).
 */
export const characterQuestDone = pgTable(
  'character_quest_done',
  {
    characterId: uuid('character_id')
      .notNull()
      .references(() => character.id, { onDelete: 'cascade' }),
    questId: text('quest_id').notNull(),
    period: text('period').notNull().default(''),
    xp: integer('xp').notNull(),
    sp: integer('sp').notNull(),
    xpApplied: boolean('xp_applied').notNull().default(false),
    /** `item_ledger.tx_id` of the reward. */
    txId: uuid('tx_id').notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.characterId, table.questId, table.period] }),
    index('character_quest_done_unpaid_idx')
      .on(table.characterId)
      .where(sql`not ${table.xpApplied}`),
  ],
);

/**
 * M4.16 (ADR 0056, docs/milestones/M4.16.md §A): settings that belong to the player: one row per section
 * of the account (`character_id` null) or of one character. `data` is the clients' own JSON (never read
 * by the server, except `fog`, which it merges), `format` its version. The newest `changed_at` wins, a
 * lower `format` never replaces a higher one. Rows of a character are deleted in the transaction of its
 * soft delete (the cascade only covers a real delete).
 */
export const accountSetting = pgTable(
  'account_setting',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'cascade' }),
    characterId: uuid('character_id').references(() => character.id, { onDelete: 'cascade' }),
    /** `ACCOUNT_SETTINGS_SECTIONS` / `CHARACTER_SETTINGS_SECTIONS` of @ronnage/protocol. */
    section: text('section').notNull(),
    format: integer('format').notNull(),
    data: jsonb('data').$type<Record<string, unknown>>().notNull(),
    /** When the player made the change (server time minus the reported age). */
    changedAt: timestamp('changed_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('account_setting_section_uq')
      .on(table.accountId, table.characterId, table.section)
      .nullsNotDistinct(),
    index('account_setting_character_idx').on(table.characterId),
    check('account_setting_section_ck', sql`char_length(${table.section}) between 1 and 32`),
    check('account_setting_format_ck', sql`${table.format} >= 1`),
    check('account_setting_data_ck', sql`jsonb_typeof(${table.data}) = 'object'`),
  ],
);

/** M5.1: actions of the operator request queue (`event_request.action`). */
export const EVENT_REQUEST_ACTIONS = ['start', 'stop', 'xp'] as const;
export type EventRequestAction = (typeof EVENT_REQUEST_ACTIONS)[number];

/**
 * M5.1 (ADR 0033, docs/milestones/M5.1.md §4.1): history of invasions and MANUAL XP boosts (the
 * scheduled weekend boost is derived from content and never stored). The server inserts a row when
 * a run starts and closes it when it ends; at most one open row per zone and kind (partial unique
 * index). A server start closes open invasion rows (`aborted`, a run never survives a restart) and
 * re-applies an open, unexpired manual boost. Read by the `events` CLI (`status`, `history`).
 */
export const eventRun = pgTable(
  'event_run',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Content id (`event.ashen_raid`, R2.3 of a chain) or `xp_boost`. */
    eventId: text('event_id').notNull(),
    kind: text('kind').$type<EventKind>().notNull(),
    zoneId: text('zone_id').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    /** `schedule`, `gm:<character name>` or `cli[:<operator>]`. */
    startedBy: text('started_by').notNull(),
    /** xp_boost only: the manual factor. */
    xpFactor: doublePrecision('xp_factor'),
    /**
     * xp_boost: when the manual boost ends by itself (`manual_max_hours`); invasion: time limit. chain: ALWAYS `started_at`:
     * a server before R2.3 takes every open row that is no invasion for a manual boost, with this end it closes it at once.
     */
    endsAt: timestamp('ends_at', { withTimezone: true }),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    /** Invasion: `EVENT_OUTCOMES`; xp_boost: `stopped` (off/replaced), `aborted`, or null (expired by time). */
    outcome: text('outcome').$type<EventOutcome>(),
    endedBy: text('ended_by'),
    /** Invasion statistics written when the run ends (null for boosts). */
    wavesTotal: integer('waves_total'),
    wavesCleared: integer('waves_cleared'),
    contributors: integer('contributors'),
    rewarded: integer('rewarded'),
    /** R2.3, kind `chain`: the step this run was (a chain has one row per step). */
    step: text('step'),
  },
  (table) => [
    uniqueIndex('event_run_one_open_idx')
      .on(table.zoneId, table.kind)
      .where(sql`${table.endedAt} IS NULL`),
    index('event_run_started_at_idx').on(table.startedAt),
    check('event_run_kind_ck', sql`${table.kind} in ('invasion', 'xp_boost', 'chain')`),
    check(
      'event_run_outcome_ck',
      sql`${table.outcome} IS NULL OR ${table.outcome} in ('success', 'failure', 'stopped', 'aborted')`,
    ),
  ],
);

/**
 * R2.3 (docs/milestones/R2.md, docs/modules/events.md): where a chain of events is, one row per zone and chain. Written when the
 * state changes and awaited at the end of every step, before anybody is paid; read once when the room starts. Wall-clock times:
 * the simulation gets what is left of them. A row for a chain that left the content is ignored and stays.
 */
export const eventChain = pgTable(
  'event_chain',
  {
    zoneId: text('zone_id').notNull(),
    /** Content id (`event.*`). */
    chainId: text('chain_id').notNull(),
    /** Step that is announced or runs, null = the chain rests. */
    step: text('step'),
    aftermath: text('aftermath'),
    aftermathUntil: timestamp('aftermath_until', { withTimezone: true }),
    /** It does not start by itself before this; null while a step runs. */
    nextAt: timestamp('next_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ name: 'event_chain_pk', columns: [table.zoneId, table.chainId] }),
    check(
      'event_chain_aftermath_ck',
      sql`(${table.aftermath} IS NULL) = (${table.aftermathUntil} IS NULL)`,
    ),
  ],
);

/**
 * M5.1 (ADR 0033, docs/milestones/M5.1.md §4.1): operator requests from the `events` CLI to the
 * running server (DB poll like P1.2 maintenance: the CLI never talks to the server directly). The
 * server reads unhandled rows oldest first every EVENTS_POLL_INTERVAL_S, applies them and writes
 * `handled_at` + `result` (`ok` or a reject reason); the CLI waits for that. Unhandled rows older
 * than `EVENT_REQUEST_MAX_AGE_S` are answered `expired` instead of applied (a stopped server must not
 * start a forgotten invasion hours later).
 */
export const eventRequest = pgTable(
  'event_request',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    action: text('action').$type<EventRequestAction>().notNull(),
    /** `start`: the invasion id. */
    eventId: text('event_id'),
    /** `xp`: the factor, null = off. */
    xpFactor: doublePrecision('xp_factor'),
    /** `cli[:<operator>]`. */
    requestedBy: text('requested_by').notNull(),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
    handledAt: timestamp('handled_at', { withTimezone: true }),
    /** `ok` or a reject reason (`unknown_event`, `event_running`, `no_event`, `invalid_factor`, `events_disabled`, `server_closed`, `expired`, `error`). */
    result: text('result'),
  },
  (table) => [
    index('event_request_pending_idx')
      .on(table.id)
      .where(sql`${table.handledAt} IS NULL`),
    check('event_request_action_ck', sql`${table.action} in ('start', 'stop', 'xp')`),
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
export type MaintenanceWindow = typeof maintenanceWindow.$inferSelect;
export type TelemetryHeat = typeof telemetryHeat.$inferSelect;
export type ItemInstance = typeof itemInstance.$inferSelect;
export type NewItemInstance = typeof itemInstance.$inferInsert;
export type ItemLedger = typeof itemLedger.$inferSelect;
export type NewItemLedger = typeof itemLedger.$inferInsert;
export type LootClaim = typeof lootClaim.$inferSelect;
export type CharacterHotbarRow = typeof characterHotbar.$inferSelect;
export type CharacterDiscoveryRow = typeof characterDiscovery.$inferSelect;
export type CharacterQuestRow = typeof characterQuest.$inferSelect;
export type CharacterQuestDoneRow = typeof characterQuestDone.$inferSelect;
export type AccountSettingRow = typeof accountSetting.$inferSelect;
export type EventRun = typeof eventRun.$inferSelect;
export type EventRequest = typeof eventRequest.$inferSelect;
export type EventChainRow = typeof eventChain.$inferSelect;

/**
 * M4.19 (ADR 0064, docs/milestones/M4.19.md §6): the bots of the server. A slot gets its account
 * (`account.kind = 'bot'`) and character once and keeps them, so the same travellers come back. Rows are
 * inserted once and never updated: no `version`.
 */
export const botProfile = pgTable(
  'bot_profile',
  {
    slot: smallint('slot').primaryKey(),
    accountId: uuid('account_id')
      .notNull()
      .unique('bot_profile_account_id_uq')
      .references(() => account.id, { onDelete: 'cascade' }),
    characterId: uuid('character_id')
      .notNull()
      .unique('bot_profile_character_id_uq')
      .references(() => character.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  // The hard cap of 50 (`BOTS_LIMITS.maxBots`) holds in the database too.
  (table) => [check('bot_profile_slot_ck', sql`${table.slot} between 0 and 49`)],
);

/**
 * M4.19: the standing wish „Oživení“ of the admin, one row (`id` 1). Absent = never switched on. Written
 * only by the running server (one process), the last write wins.
 */
export const botControl = pgTable(
  'bot_control',
  {
    id: smallint('id').primaryKey().default(1),
    lifeOn: boolean('life_on').notNull(),
    lifeCount: smallint('life_count').notNull(),
    /** Null = the whole day. */
    lifeHours: jsonb('life_hours').$type<BotsHours>(),
    /** Area ids; empty = wherever the level fits. */
    lifeRegions: jsonb('life_regions').$type<string[]>().notNull().default([]),
    lifeEndsAt: timestamp('life_ends_at', { withTimezone: true }),
    changedAt: timestamp('changed_at', { withTimezone: true }).notNull(),
    /** `gm:<character name>`. */
    changedBy: text('changed_by').notNull(),
  },
  (table) => [
    check('bot_control_one_row_ck', sql`${table.id} = 1`),
    check('bot_control_count_ck', sql`${table.lifeCount} between 0 and 50`),
  ],
);

/**
 * G1 (ADR 0098): the door for guests, one row, written by `gm_command guests`; no row = open. The limits are configuration (GUESTS_MAX,
 * GUESTS_PER_DAY).
 */
export const guestControl = pgTable(
  'guest_control',
  {
    id: smallint('id').primaryKey().default(1),
    open: boolean('open').notNull(),
    changedAt: timestamp('changed_at', { withTimezone: true }).notNull(),
    /** `gm:<character name>`. */
    changedBy: text('changed_by').notNull(),
  },
  (table) => [check('guest_control_one_row_ck', sql`${table.id} = 1`)],
);

/**
 * M4.19: load tests, the running one (`ended_at` null, at most one) and the last
 * `BOTS_LIMITS.keptReports`. A start of the server closes an open row with the outcome `restart`.
 */
export const botLoadRun = pgTable(
  'bot_load_run',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    startedBy: text('started_by').notNull(),
    count: smallint('count').notNull(),
    minutes: smallint('minutes').notNull(),
    serverVersion: text('server_version').notNull(),
    budgetMs: doublePrecision('budget_ms').notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    outcome: text('outcome').$type<BotsLoadOutcome>(),
    /** Written after every step, so a crash keeps the finished ones. */
    steps: jsonb('steps').$type<BotsLoadStep[]>().notNull().default([]),
  },
  (table) => [
    uniqueIndex('bot_load_run_one_open_idx')
      .on(sql`(true)`)
      .where(sql`${table.endedAt} IS NULL`),
    index('bot_load_run_started_at_idx').on(table.startedAt),
    check('bot_load_run_count_ck', sql`${table.count} between 1 and 50`),
    check('bot_load_run_minutes_ck', sql`${table.minutes} between 1 and 60`),
    check('bot_load_run_end_ck', sql`(${table.endedAt} IS NULL) = (${table.outcome} IS NULL)`),
  ],
);
