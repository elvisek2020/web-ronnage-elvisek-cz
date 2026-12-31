/**
 * Moderation contracts (M4.7, ADR 0023, ADR 0024, docs/milestones/M4.7.md §4). FROZEN for the build
 * phase:
 * - `ModerationRepository` is what the zone room and housekeeping use. Implementations: Drizzle
 *   `persistence/moderation.ts` (W2) and memory `persistence/memory-moderation.ts` (W1, used by
 *   the room tests and `test/fixtures.ts testDeps`).
 * - `ModerationAdminRepository` adds the operator CLI operations (Drizzle only, W2).
 * - M4.12 (docs/milestones/M4.12.md §6.1, ADR 0045): `findCharacterAccount` is new and `ban`,
 *   `unban`, `listSanctions` moved up from `ModerationAdminRepository` (in-game ban for gm/admin,
 *   account lookup and offline mute); both implementations provide them.
 * Semantics are specified per method; W2's contract tests run the room-facing part against both
 * implementations (`test/moderation-repository-cases.ts`).
 */
import type { AccountRole, ChatMessageChannel, ReportCategory } from '@ronnage/protocol';
import type { AccountsAdminRepository } from '../accounts-admin/types';
import type { PasswordChanges } from '../auth/password-changes';
import type { GuestDoor } from '../guests/types';
import type {
  AccountKind,
  PlayerReportContextLine,
  PlayerReportStatus,
  SanctionKind,
} from '../persistence/schema';

export type { AccountRole } from '@ronnage/protocol';
export {
  PLAYER_REPORT_STATUSES,
  SANCTION_KINDS,
  type PlayerReportContextLine,
  type PlayerReportStatus,
  type SanctionKind,
} from '../persistence/schema';

/**
 * `account.banned_until` written for a permanent ban (login/refresh compare it with now; a real
 * date keeps every existing check working). Displayed as "permanent" by the CLI.
 */
export const PERMANENT_BAN_UNTIL = new Date('9999-12-31T23:59:59.000Z');

/** Numeric order of roles for "equal or higher" checks (ADR 0024 §2). */
export const ROLE_RANK: Readonly<Record<AccountRole, number>> = { player: 0, gm: 1, admin: 2 };

/** True for `gm` and `admin` (may use GM commands). */
export function isStaff(role: AccountRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK.gm;
}

/** An active mute; `until` null = permanent (no `expires_at`). */
export interface ActiveMute {
  readonly until: Date | null;
}

/** What the room needs to know about an account (join, moderation poll). */
export interface ModerationStatus {
  readonly accountId: string;
  readonly role: AccountRole;
  /** `account.banned_until` when it lies in the future (at `now`), else null. */
  readonly bannedUntil: Date | null;
  /**
   * The active mute with the latest end (permanent wins), null = none. Active = not revoked and
   * (`expires_at` null or > now).
   */
  readonly mute: ActiveMute | null;
}

/**
 * M4.12 (§6.1): a character by name key with its account's moderation state, read now (the target
 * of `ban`, `unban`, `player_lookup` and an offline `mute` / `unmute`).
 */
export interface CharacterAccountRecord {
  readonly characterId: string;
  /** The stored name (casing as created). */
  readonly name: string;
  readonly level: number;
  readonly classId: string;
  readonly accountId: string;
  /** `account.role`, read now. */
  readonly role: AccountRole;
  /** `account.banned_until` when it lies after `now`, else null. */
  readonly bannedUntil: Date | null;
  /** The active mute with the latest end (permanent wins), null = none. */
  readonly mute: ActiveMute | null;
  /** The character is soft-deleted (M4.11). */
  readonly deleted: boolean;
  /**
   * OTHER accounts that have or had a character of this name (M4.11 frees a name on deletion),
   * newest character first, at most `ADMIN_TOOLS_LIMITS.maxOtherAccounts`.
   */
  readonly otherAccountIds: readonly string[];
  /** G1: the account of a guest; absent = no. */
  readonly guest?: true;
}

/** What the per-command GM check needs (`staffStatusOf`). */
export interface StaffStatus {
  readonly role: AccountRole;
  /** `account.banned_until` when it lies in the future (at `now`), else null. */
  readonly bannedUntil: Date | null;
}

export interface BlockRecord {
  readonly blockedAccountId: string;
  /** Character name used when blocking (display). */
  readonly blockedName: string;
  readonly createdAt: Date;
}

/** Loaded once in onAuth: the status plus the account's block list (oldest first). */
export interface JoinModerationProfile extends ModerationStatus {
  readonly blocks: readonly BlockRecord[];
  /** M4.19 (ADR 0064): `bot` = one of the server's bots, joins only with a token issued for it; `guest` (G1): a person without an account. */
  readonly kind: AccountKind;
}

export interface BlockInput {
  readonly accountId: string;
  readonly blockedAccountId: string;
  /** Display name (the target character's name as stored). */
  readonly blockedName: string;
  /** `characterNameKey(blockedName)` from @ronnage/shared. */
  readonly blockedNameKey: string;
}

export type BlockResult = 'ok' | 'already' | 'limit';
export type UnblockResult = 'ok' | 'not_blocked';

/** Who issued or revoked a sanction. */
export interface ModerationActor {
  /** GM account; null = operator CLI. */
  readonly accountId: string | null;
  /** `gm:<character name>` or `cli[:<operator>]` (stored in the sanction / audit). */
  readonly label: string;
}

export interface NewSanctionInput {
  readonly accountId: string;
  readonly kind: SanctionKind;
  readonly reason: string | null;
  /** null = permanent. */
  readonly expiresAt: Date | null;
  readonly by: ModerationActor;
}

export interface SanctionRecord {
  readonly id: string;
  readonly accountId: string;
  readonly kind: SanctionKind;
  readonly reason: string | null;
  readonly createdAt: Date;
  readonly expiresAt: Date | null;
  readonly createdByAccountId: string | null;
  readonly createdByLabel: string;
  readonly revokedAt: Date | null;
  readonly revokedByLabel: string | null;
  readonly version: number;
}

/** One `gm_audit` row to append (ADR 0024 §5). `params` must be JSON (no secrets, no e-mails). */
export interface AuditEntryInput {
  readonly source: 'game' | 'cli';
  readonly actorAccountId: string | null;
  readonly actorLabel: string;
  readonly actorRole: AccountRole | null;
  readonly command: string;
  readonly targetAccountId: string | null;
  readonly targetLabel: string | null;
  readonly params: Readonly<Record<string, unknown>>;
  /** `ok` or a failure reason. */
  readonly result: string;
  /** The command changed something. */
  readonly applied: boolean;
}

export interface AuditRecord extends AuditEntryInput {
  readonly id: number;
  readonly createdAt: Date;
}

export interface NewPlayerReportInput {
  readonly reporterAccountId: string;
  readonly reporterCharacterId: string | null;
  readonly targetAccountId: string;
  readonly targetCharacterId: string | null;
  readonly targetName: string;
  readonly category: ReportCategory;
  readonly note: string | null;
  readonly zoneId: string | null;
  /** Oldest first, at most `moderation.reports.context_lines`. */
  readonly context: readonly PlayerReportContextLine[];
}

export interface PlayerReportRecord extends NewPlayerReportInput {
  readonly id: string;
  readonly status: PlayerReportStatus;
  readonly createdAt: Date;
  readonly resolvedAt: Date | null;
  readonly resolvedBy: string | null;
  readonly resolutionNote: string | null;
  readonly version: number;
}

/** Zone room + housekeeping operations. Every method may reject on a database error. */
export interface ModerationRepository {
  /**
   * What the HTTP API tells the room: whoever holds the same repository hears the same news. It lives here because both have
   * this one anyway and ending a connection is the room's moderation (`ZoneSocial`).
   */
  readonly passwordChanges: PasswordChanges;
  /** G1 (ADR 0098): the door for guests, here for the same reason. `joinProfile` tells it who joins (`note`). */
  readonly guests: GuestDoor;
  /** U1 (ADR 0106): the accounts for „Uživatelé“ in „Správa hry“, here for the same reason; only reads. Absent (CLI, tests) = `error`. */
  readonly people?: AccountsAdminRepository;
  /** Status + block list of an account; null when the account does not exist. */
  joinProfile(accountId: string, now: Date): Promise<JoinModerationProfile | null>;
  /**
   * Current status of many accounts (the room's moderation poll every MODERATION_POLL_INTERVAL_S,
   * one query). Unknown ids are omitted. At most 1000 ids per call.
   */
  statuses(accountIds: readonly string[], now: Date): Promise<ModerationStatus[]>;
  /** `account.role`, read now (GM target check, CLI); null when the account does not exist. */
  roleOf(accountId: string): Promise<AccountRole | null>;
  /**
   * `account.role` and the ban in force at `now` (`banned_until > now`), read now in one query:
   * the per-command GM check (a banned staff account is refused even before the poll kicks it).
   * Null when the account does not exist.
   */
  staffStatusOf(accountId: string, now: Date): Promise<StaffStatus | null>;
  /**
   * Inserts a block in one transaction: `already` if the pair exists, `limit` if the account
   * already has `max` rows, else inserts and returns `ok`. Self-blocks are refused by the caller.
   */
  block(input: BlockInput, max: number, now: Date): Promise<BlockResult>;
  /**
   * Deletes the account's rows whose `blocked_name_key = nameKey` OR whose blocked account owns a
   * character with `character.name_key = nameKey`; `not_blocked` when none was deleted.
   */
  unblock(accountId: string, nameKey: string): Promise<UnblockResult>;
  /** Oldest first. */
  listBlocks(accountId: string): Promise<BlockRecord[]>;
  /** One transaction: insert the `mute` sanction and append `audit`; returns the sanction. */
  mute(input: NewSanctionInput, audit: AuditEntryInput, now: Date): Promise<SanctionRecord>;
  /**
   * One transaction: revoke every active mute of the account (`revoked_at = now`,
   * `revoked_by_label`, `version + 1`) and append `audit`; returns the number revoked.
   */
  unmute(
    accountId: string,
    by: ModerationActor,
    audit: AuditEntryInput,
    now: Date,
  ): Promise<number>;
  /**
   * M4.12: the character whose `name_key` is `nameKey` (`characterNameKey`) with its account's
   * role, ban and mute at `now`: the live owner of the name, else the most recently deleted
   * character (M4.11, deleting never dodges a sanction). With `accountRef` (first 8 characters of
   * an account id) only characters of that account count. Null when no such character exists.
   */
  findCharacterAccount(
    nameKey: string,
    now: Date,
    accountRef?: string,
  ): Promise<CharacterAccountRecord | null>;
  /**
   * One transaction: append `audit`, insert the `ban` sanction, set `account.banned_until =
   * expiresAt ?? PERMANENT_BAN_UNTIL` (only ever later than the current value), revoke every
   * session of the account (`revoked_at = now`). Moved here from `ModerationAdminRepository`
   * in M4.12 (the room bans too).
   */
  ban(input: NewSanctionInput, audit: AuditEntryInput, now: Date): Promise<SanctionRecord>;
  /**
   * One transaction: append `audit`, revoke every active ban sanction, set `account.banned_until =
   * null`; returns the number of revoked sanctions. Moved here in M4.12.
   */
  unban(accountId: string, by: ModerationActor, audit: AuditEntryInput, now: Date): Promise<number>;
  /** Newest first (`created_at DESC, id`); `limit` absent = all (clamped 1–500). Moved here in M4.12. */
  listSanctions(accountId: string, limit?: number): Promise<SanctionRecord[]>;
  /** Appends one audit row (append-only table). */
  appendAudit(entry: AuditEntryInput, now: Date): Promise<AuditRecord>;
  /**
   * M4.12 round 2: the last applied `announce` rows of `gm_audit` (the „Oznámení“ history of the
   * admin menu), newest first (`id DESC`), `limit` clamped 1–50.
   */
  listAnnouncements(limit: number): Promise<AuditRecord[]>;
  insertReport(input: NewPlayerReportInput, now: Date): Promise<PlayerReportRecord>;
  /** Reports of a reporter created at or after `since` (rate limit per hour). */
  countReportsSince(reporterAccountId: string, since: Date): Promise<number>;
  /** Deletes `actioned`/`dismissed` reports resolved before `before`; returns the row count. */
  deleteResolvedReportsBefore(before: Date): Promise<number>;
}

/** How the operator CLI names an account. */
export type ModerationTargetRef =
  | { readonly kind: 'character'; readonly name: string }
  | { readonly kind: 'email'; readonly email: string }
  | { readonly kind: 'account'; readonly accountId: string };

export interface ResolvedTarget {
  readonly accountId: string;
  /** Character name (character refs) or the account id prefix; never the e-mail. */
  readonly label: string;
  readonly characterId: string | null;
}

export interface ReportListFilter {
  /** Absent = every status. */
  readonly status?: PlayerReportStatus;
  /** 1–500. */
  readonly limit: number;
}

export interface AuditListFilter {
  readonly limit: number;
  readonly actorAccountId?: string;
  readonly targetAccountId?: string;
}

/** Operator CLI operations (Drizzle only). Mutations append their own `source: 'cli'` audit row. */
export interface ModerationAdminRepository extends ModerationRepository {
  /** Character by name key (`characterNameKey`), account by lower-cased e-mail or by id. */
  resolveTarget(ref: ModerationTargetRef): Promise<ResolvedTarget | null>;
  /** One transaction: set `account.role`, append `audit`; returns the previous role (null = unknown account). */
  setRole(
    accountId: string,
    role: AccountRole,
    audit: AuditEntryInput,
  ): Promise<AccountRole | null>;
  /** Newest first. */
  listAudit(filter: AuditListFilter): Promise<AuditRecord[]>;
  /** Newest first (`created_at DESC, id`). */
  listReports(filter: ReportListFilter): Promise<PlayerReportRecord[]>;
  /** Same reference rules as bug reports (`/^[0-9a-f-]{8,36}$/`, LIMIT 2 for ambiguity). */
  findReportsByReference(reference: string): Promise<PlayerReportRecord[]>;
  /** Guarded by `version`; false when the version moved or the report does not exist. */
  resolveReport(
    id: string,
    status: Exclude<PlayerReportStatus, 'new'>,
    note: string | null,
    by: string,
    expectedVersion: number,
    now: Date,
  ): Promise<boolean>;
}

/** Channel of a ring buffer line (same as the wire channel). */
export type RingChannel = ChatMessageChannel;
