/**
 * M4.12 (protocol v10, ADDITIVE – no bump; docs/milestones/M4.12.md §3, ADR 0045): „Správa hry“ 2.
 * - In-game ban / unban (`ban`, `unban`) for BOTH `gm` and `admin`, always only on an account of a
 *   LOWER role (gm → players, admin → players and gm), never on the own account. Supersedes the
 *   "ban stays CLI-only" rule of ADR 0024 / ADR 0037 §5 (the CLI keeps working unchanged).
 * - Account lookup by character name that also works for offline characters (`player_lookup` →
 *   `gm_player`). Since M4.12 `mute` / `unmute` (chat.ts) also accept an offline character (the
 *   server resolves the name in the DB when nobody of that name is online); `kick`, `teleport_to`,
 *   `summon` and `give` stay online-only.
 * - Bug report inbox over the P1 `bug_report` table (ADR 0019): `bug_reports_list` →
 *   `gm_bug_reports`, `bug_report_show` → `gm_bug_report`, `bug_report_mark` → `gm_bug_report`
 *   (updated row). Staff (gm and admin) read and change the status.
 *
 * Every command is a `gm_command` variant: the server re-reads the sender's role (and ban) in the
 * DB on EVERY command, writes the `gm_audit` row BEFORE the effect (ban/unban/mute/unmute in the
 * same transaction as the sanction), answers `gm_result`, rate limit `gm_command` 2/s unchanged.
 * Variants, reject reasons and success keys are spread at the END of the GM lists in chat.ts (after
 * the M4.10 ones); the S->C messages are merged at the END of `ServerMessages`.
 *
 * Import rule: this file imports nothing from chat.ts / bug-report.ts / http.ts, not even types
 * (chat.ts imports this file; bug-report.ts → http.ts → client-messages.ts → chat.ts is a cycle that
 * dependency-cruiser also flags for type-only imports). The name and reason schemas come in through
 * `adminToolsGmCommandSchemas(refs)`, called once in chat.ts; `GmBugReportCategory`,
 * `GmClientErrorEntry` and `GmToolsRole` are spelled out here and kept equal to
 * `BugReportCategory`, `ClientErrorEntry` and `AccountRole` by admin-tools.test.ts.
 *
 * FINAL CONTRACT (designer). Shapes are frozen; changes go through the integrator.
 */
import { z } from 'zod';

/** Wire limits of the M4.12 admin tools. */
export const ADMIN_TOOLS_LIMITS = {
  /** Longest in-game ban in days (= CLI `moderation ban --days` bound `BAN_DAYS_MAX`). */
  maxBanDays: 3650,
  /** Most rows of one `gm_bug_reports` page (`bug_reports_list.limit`). */
  bugReportPageMax: 50,
  /** Code points of `GmBugReportSummary.preview` (description cut with `…`). */
  bugReportPreviewCodePoints: 140,
  /** Most sanctions in `gm_player.sanctions` (newest first). */
  maxSanctionEntries: 10,
  /** Most account references in `gm_player.otherAccounts`. */
  maxOtherAccounts: 5,
  /** Round 2: most entries of `gm_announcements` (newest first). */
  maxAnnouncementHistory: 8,
  /** Round 2: most entries of `gm_maintenance_history` (newest first). */
  maxMaintenanceHistory: 6,
} as const;

/** Stored bug report states (= server `BUG_REPORT_STATUSES`; a server test keeps them equal). */
export const GM_BUG_REPORT_STATUSES = ['new', 'seen', 'resolved'] as const;
export type GmBugReportStatus = (typeof GM_BUG_REPORT_STATUSES)[number];

/** Inbox filters: a status or `all`. */
export const GM_BUG_REPORT_FILTERS = [...GM_BUG_REPORT_STATUSES, 'all'] as const;
export type GmBugReportFilter = (typeof GM_BUG_REPORT_FILTERS)[number];

/** Schemas chat.ts hands in (no runtime import of chat.ts here, see the file comment). */
export interface AdminToolsSchemaRefs<
  Name extends z.ZodType<string, string>,
  Reason extends z.ZodType<string, string>,
> {
  /** `CharacterNameRefSchema` (letters only, ≤ `CHAT_LIMITS.maxNameLength`). */
  readonly name: Name;
  /** REQUIRED GM reason: `plainText(CHAT_LIMITS.maxGmReasonCodePoints)` (120 code points). */
  readonly reason: Reason;
}

/**
 * Optional `account` of `ban`, `unban`, `player_lookup`, `mute` and `unmute`: the first 8
 * characters of the account id as shown in the lookup card and the bug report inbox. A name can
 * change hands (M4.11 frees it on deletion), so with `account` the target is the character of that
 * name on exactly that account (else `not_found`); without it the live owner of the name wins.
 */
export const GmAccountRefSchema = z.string().regex(/^[0-9a-f]{8}$/, 'must be 8 hex characters');

// --- GM commands (chat.ts `GmCommandSchema` includes these variants, at the END) ---------------

/**
 * - `ban {target, days, reason}`: bans the ACCOUNT of the character `target` (online or offline)
 *   for `days` days (1–`maxBanDays`) or permanently (`days: null`); `reason` is required. Same DB
 *   operation as the CLI (`account_sanction` kind `ban`, `account.banned_until` only ever extended,
 *   every refresh session revoked, audit row – all one transaction), then every live connection of
 *   that account in the zone gets `error 4008 banned` and is closed (no combat linger).
 * - `unban {target}`: revokes every active ban of the target's account and clears
 *   `account.banned_until` (CLI `unban`); `not_banned` when no ban is in force.
 * - `player_lookup {target}`: the account behind a character name (online or offline) →
 *   `gm_player`, then `gm_result ok {name}`. Read-only, audited (like `who`).
 * - `bug_reports_list {status, before?, limit}`: one page of the inbox, newest first
 *   (`created_at DESC, id DESC`); `before` = id of the last row of the previous page (keyset; an
 *   unknown/deleted id = an empty page with `hasMore: false`) → `gm_bug_reports`, then
 *   `gm_result ok {count}`.
 * - `bug_report_show {id}`: one report in full → `gm_bug_report`, then `gm_result ok {ref}`.
 * - `bug_report_mark {id, status}`: sets the status (any → any, also back to `new`) →
 *   `gm_bug_report` (the updated row + counts), then `gm_result ok {ref, status}`.
 * - Round 2 (docs/milestones/M4.12.md §16): `announce_history {}` → `gm_announcements` (the last
 *   applied `announce` rows of `gm_audit`), `maintenance_history {}` → `gm_maintenance_history`
 *   (the last P1.2 `maintenance_window` rows; without a repository `maintenance_disabled`), each
 *   then `gm_result ok {count}`. Read-only, gm and admin, audited like `who`.
 */
export function adminToolsGmCommandSchemas<
  Name extends z.ZodType<string, string>,
  Reason extends z.ZodType<string, string>,
>(refs: AdminToolsSchemaRefs<Name, Reason>) {
  return [
    z.strictObject({
      cmd: z.literal('ban'),
      target: refs.name,
      days: z.number().int().min(1).max(ADMIN_TOOLS_LIMITS.maxBanDays).nullable(),
      reason: refs.reason,
      account: GmAccountRefSchema.optional(),
    }),
    z.strictObject({
      cmd: z.literal('unban'),
      target: refs.name,
      account: GmAccountRefSchema.optional(),
    }),
    z.strictObject({
      cmd: z.literal('player_lookup'),
      target: refs.name,
      account: GmAccountRefSchema.optional(),
    }),
    z.strictObject({
      cmd: z.literal('bug_reports_list'),
      status: z.enum(GM_BUG_REPORT_FILTERS),
      before: z.uuid().optional(),
      limit: z.number().int().min(1).max(ADMIN_TOOLS_LIMITS.bugReportPageMax),
    }),
    z.strictObject({ cmd: z.literal('bug_report_show'), id: z.uuid() }),
    z.strictObject({
      cmd: z.literal('bug_report_mark'),
      id: z.uuid(),
      status: z.enum(GM_BUG_REPORT_STATUSES),
    }),
    // Round 2 (§16): history of the Oznámení and Údržba tabs; keep at the END.
    z.strictObject({ cmd: z.literal('announce_history') }),
    z.strictObject({ cmd: z.literal('maintenance_history') }),
  ] as const;
}

export const ADMIN_TOOLS_GM_COMMAND_NAMES = [
  'ban',
  'unban',
  'player_lookup',
  'bug_reports_list',
  'bug_report_show',
  'bug_report_mark',
  'announce_history',
  'maintenance_history',
] as const;
export type AdminToolsGmCommandName = (typeof ADMIN_TOOLS_GM_COMMAND_NAMES)[number];

/**
 * Read-only panel commands whose `gm_result` the chat does NOT echo into the Systém tab (the admin
 * panel shows them inline). Includes the M4.10 `who` (it used to add a Systém line on every panel
 * open). Failures of these commands are not echoed either: the panel shows them.
 */
export const ADMIN_QUIET_GM_COMMANDS: readonly string[] = [
  'who',
  'player_lookup',
  'bug_reports_list',
  'bug_report_show',
  'announce_history',
  'maintenance_history',
];

/**
 * Extra `GM_REJECT_REASONS` of M4.12 (existing ones are reused: `not_found` {name} for an unknown
 * character, `self` for the own account, `protected` {name} for an equal or higher role, `error`
 * for a DB failure, `forbidden` for non-staff):
 * - `not_banned`           – `unban` while no ban is in force (`params.name`);
 * - `bug_report_not_found` – `bug_report_show|mark` of an id that does not exist (any more);
 * - `bug_reports_disabled` – the room runs without a bug report repository (fixtures; production
 *                            always passes it).
 */
export const ADMIN_TOOLS_GM_REJECT_REASONS = {
  not_banned: { i18nKey: 'ui.gm.result.not_banned' },
  bug_report_not_found: { i18nKey: 'ui.gm.result.bug_report_not_found' },
  bug_reports_disabled: { i18nKey: 'ui.gm.result.bug_reports_disabled' },
} as const satisfies Record<string, { i18nKey: string }>;

/**
 * Success keys and params: `ban {name, days}` (a permanent ban uses `ADMIN_GM_BAN_PERMANENT_KEY
 * {name}` instead, put into `gm_result.i18nKey` by the server), `unban {name}`,
 * `player_lookup {name}`, `bug_reports_list {count}` (rows of this page), `bug_report_show {ref}`,
 * `bug_report_mark {ref, status}` (`ref` = first 8 characters of the id), `announce_history {count}`,
 * `maintenance_history {count}` (entries sent).
 */
export const ADMIN_TOOLS_GM_SUCCESS_KEYS = {
  ban: 'ui.gm.result.banned',
  unban: 'ui.gm.result.unbanned',
  player_lookup: 'ui.gm.result.player_found',
  bug_reports_list: 'ui.gm.result.bug_reports_listed',
  bug_report_show: 'ui.gm.result.bug_report_shown',
  bug_report_mark: 'ui.gm.result.bug_report_marked',
  announce_history: 'ui.gm.result.announce_history',
  maintenance_history: 'ui.gm.result.maintenance_history',
} as const satisfies Record<AdminToolsGmCommandName, string>;

/** `gm_result.i18nKey` of a successful permanent ban (`days: null`), params `{name}`. */
export const ADMIN_GM_BAN_PERMANENT_KEY = 'ui.gm.result.banned_permanent';

/** i18n keys the M4.12 protocol references outside the GM lists (content-build requires them). */
export const ADMIN_TOOLS_PROTOCOL_I18N_KEYS: readonly string[] = [ADMIN_GM_BAN_PERMANENT_KEY];

// --- S->C ------------------------------------------------------------------------------------

/** = `BugReportCategory` of bug-report.ts (spelled out, see the file comment). */
export type GmBugReportCategory =
  'gameplay' | 'graphics' | 'controls' | 'connection' | 'performance' | 'text' | 'other';

/** = `ClientErrorEntry` of bug-report.ts (spelled out, see the file comment). */
export interface GmClientErrorEntry {
  atMs: number;
  kind: 'error' | 'unhandled_rejection' | 'console';
  message: string;
  source?: string | undefined;
}

/** = `BugReportView` of bug-report.ts (spelled out, see the file comment). */
export interface GmBugReportView {
  camera: { look: number; tilt: number; dist: number };
  heading: number;
  floorM: number;
  time: number;
  weather: string;
  tide?: { share: number; rising: boolean } | undefined;
  quality: string;
  touch: boolean;
  windows: string[];
  target?: string | undefined;
}

/** = `AccountRole` of chat.ts (spelled out: no import of chat.ts, see the file comment). */
export type GmToolsRole = 'player' | 'gm' | 'admin';

/**
 * One sanction of the looked-up account (newest first). Times are epoch ms; `expiresAt` null =
 * without end; `revokedAt` null = not revoked. `by` = `gm:<character name>` or `cli[:<operator>]`
 * (never an e-mail); `reason` as written by the staff member (rendered with `textContent` only).
 */
export interface GmSanctionEntry {
  kind: 'mute' | 'ban';
  createdAt: number;
  expiresAt: number | null;
  revokedAt: number | null;
  by: string;
  reason: string | null;
}

/**
 * S->C `gm_player` (asking staff member only), the answer to `player_lookup`, sent right before
 * `gm_result ok`. Never contains an e-mail address, an IP or the full account id.
 */
export interface GmPlayerMessage {
  /** The character's stored name (casing as created). */
  name: string;
  level: number;
  classId: string;
  /** First 8 characters of the account id (the CLI target `account:<uuid>` needs the full id). */
  accountRef: string;
  /** Account role read from the DB now. */
  role: GmToolsRole;
  /** True while this character is a live member of the zone (kick/teleport/summon/give possible). */
  online: boolean;
  /** True when the character belongs to the asking staff member's own account (no sanctions). */
  own: boolean;
  /** null = not banned, 0 = banned permanently, else the end (epoch ms). */
  bannedUntil: number | null;
  /** Like `chat_status.mutedUntil`: null = not muted, 0 = muted without end, else epoch ms. */
  mutedUntil: number | null;
  /** Newest first, at most `ADMIN_TOOLS_LIMITS.maxSanctionEntries`. */
  sanctions: GmSanctionEntry[];
  /** True when the character is soft-deleted (M4.11); absent = live. */
  deleted?: boolean;
  /**
   * `accountRef` of OTHER accounts that have or had a character of this name (M4.11: a deleted
   * name can be reused), newest character first, at most `ADMIN_TOOLS_LIMITS.maxOtherAccounts`;
   * absent = none. The panel warns, `player_lookup {target, account}` opens such an account.
   */
  otherAccounts?: string[];
  /** G1: the account of a guest, so every ban is final and an unban gives nothing back; absent = no. */
  guest?: true;
}

/** Number of stored reports per status (the „Hlášení chyb“ tab badge shows `new`). */
export interface GmBugReportCounts {
  new: number;
  seen: number;
  resolved: number;
}

/** One inbox row. Never an e-mail or IP (the table stores neither). */
export interface GmBugReportSummary {
  /** Full report id (uuid; `bug_report_show|mark` take it). */
  id: string;
  /** First 8 characters of the id (= the reference the player saw, `bugReportReference`). */
  ref: string;
  /** Epoch ms. */
  createdAt: number;
  status: GmBugReportStatus;
  category: GmBugReportCategory | null;
  /**
   * Name of the reporting character; null only for a report sent without a character (outside the
   * world). A soft-deleted character (M4.11) keeps its name, see `characterDeleted`.
   */
  characterName: string | null;
  /** True when that character is soft-deleted (its name may belong to someone else now). */
  characterDeleted?: boolean;
  /** First 8 characters of the reporting account id. */
  accountRef: string;
  zoneId: string | null;
  clientVersion: string;
  /** Description cut to `ADMIN_TOOLS_LIMITS.bugReportPreviewCodePoints` code points (+ `…`). */
  preview: string;
  /** Number of captured client errors. */
  errorCount: number;
}

/** S->C `gm_bug_reports`: one inbox page, sent right before `gm_result ok {count}`. */
export interface GmBugReportsMessage {
  /** Echo of the request filter. */
  status: GmBugReportFilter;
  /** Echo of the request cursor (null = first page). */
  before: string | null;
  /** Newest first, at most the requested `limit`. */
  reports: GmBugReportSummary[];
  /** True when at least one more row exists after the last one. */
  hasMore: boolean;
  counts: GmBugReportCounts;
}

/** One report in full (texts already redacted when stored, ADR 0019). */
export interface GmBugReportDetail extends Omit<GmBugReportSummary, 'preview'> {
  description: string;
  serverVersion: string;
  /** Epoch ms of the last status change; null = never changed. */
  statusChangedAt: number | null;
  position: { x: number; z: number } | null;
  viewport: { width: number; height: number } | null;
  /** Truncated `User-Agent` header (≤ 512 characters). */
  userAgent: string | null;
  /** Additive: level and class of the character when it reported, and what it saw (absent = unknown). */
  characterLevel?: number;
  characterClass?: string;
  view?: GmBugReportView;
  /** M4.16 (additive): the measurement of the performance monitor, when it was on. */
  performance?: string;
  /** Captured client errors, newest last (≤ 20). */
  errors: GmClientErrorEntry[];
}

/** S->C `gm_bug_report`: answer to `bug_report_show` and `bug_report_mark` (before `gm_result`). */
export interface GmBugReportMessage {
  report: GmBugReportDetail;
  counts: GmBugReportCounts;
}

/**
 * Round 2: who did something, as stored (`gm:<character name>`, `cli`, `cli:<operator>`); never an
 * e-mail. The client renders it („GM Jméno“, „konzole (CLI)“).
 */
export type GmActorLabel = string;

/** One sent zone announcement (an applied `announce` row of `gm_audit`). */
export interface GmAnnouncementEntry {
  /** Epoch ms of the audit row. */
  at: number;
  by: GmActorLabel;
  /** The announced text (plain text, ≤ `CHAT_LIMITS.maxTextCodePoints`; `textContent` only). */
  text: string;
}

/** S->C `gm_announcements` (asking staff member only), before `gm_result ok {count}`. */
export interface GmAnnouncementsMessage {
  /** Newest first, at most `ADMIN_TOOLS_LIMITS.maxAnnouncementHistory`. */
  entries: GmAnnouncementEntry[];
}

/** = `MaintenanceReason` of maintenance.ts (spelled out; admin-tools.test.ts keeps them equal). */
export type GmMaintenanceReason = 'update' | 'fix' | 'database' | 'hardware';

/** One P1.2 `maintenance_window` row (times epoch ms). */
export interface GmMaintenanceEntry {
  announcedAt: number;
  shutdownAt: number;
  reason: GmMaintenanceReason | null;
  announcedBy: GmActorLabel;
  /** null = not cancelled. */
  cancelledAt: number | null;
  cancelledBy: GmActorLabel | null;
  /** null = not completed (a first server start after `shutdownAt` completes it). */
  completedAt: number | null;
}

/** S->C `gm_maintenance_history` (asking staff member only), before `gm_result ok {count}`. */
export interface GmMaintenanceHistoryMessage {
  /** Newest first (by `announcedAt`), at most `ADMIN_TOOLS_LIMITS.maxMaintenanceHistory`. */
  entries: GmMaintenanceEntry[];
}

/** S->C messages of M4.12, merged at the END of `ServerMessages` (server-messages.ts). */
export interface AdminToolsServerMessages {
  gm_player: GmPlayerMessage;
  gm_bug_reports: GmBugReportsMessage;
  gm_bug_report: GmBugReportMessage;
  /** Round 2 (§16). */
  gm_announcements: GmAnnouncementsMessage;
  gm_maintenance_history: GmMaintenanceHistoryMessage;
}
