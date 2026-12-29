/**
 * Bug report contracts (P1, ADR 0019, docs/milestones/P1.md §4). FROZEN for the build phase: the
 * bug report writer implements the repository (Drizzle + memory), the service, the route and the
 * operator CLI against these types.
 */
import type { BugReportCategory, BugReportView, ClientErrorEntry } from '@ronnage/protocol';
import type { BugReportStatus } from '../persistence/schema';

export type { BugReportStatus } from '../persistence/schema';
export { BUG_REPORT_STATUSES } from '../persistence/schema';

/** What the service inserts (texts already redacted, user agent truncated, character verified). */
export interface NewBugReportInput {
  readonly accountId: string;
  /** Null unless the character belongs to the account (`CharacterRepository.findOwned`). */
  readonly characterId: string | null;
  /** Of that character as last saved, null without one. */
  readonly characterLevel: number | null;
  readonly characterClass: string | null;
  readonly category: BugReportCategory | null;
  readonly description: string;
  readonly clientVersion: string;
  /** APP_VERSION of the server that received the report. */
  readonly serverVersion: string;
  readonly zoneId: string | null;
  readonly posX: number | null;
  readonly posZ: number | null;
  readonly userAgent: string | null;
  readonly viewportWidth: number | null;
  readonly viewportHeight: number | null;
  /** M4.16: text of the performance monitor (redacted), null = it was off. */
  readonly performance: string | null;
  /** What the player saw, in numbers; null = not said. */
  readonly view: BugReportView | null;
  /** Newest last, at most `BUG_REPORT_LIMITS.maxClientErrors`. */
  readonly clientErrors: readonly ClientErrorEntry[];
}

/** One stored report. */
export interface BugReportRecord extends NewBugReportInput {
  readonly id: string;
  readonly status: BugReportStatus;
  readonly createdAt: Date;
  readonly statusChangedAt: Date | null;
  readonly version: number;
}

export interface BugReportListFilter {
  /** Absent = every status. */
  readonly status?: BugReportStatus;
  /** 1–500. */
  readonly limit: number;
}

/** M4.12 (§6.1): an inbox row = the report plus the reporting character's current name. */
export interface BugReportInboxRecord extends BugReportRecord {
  /**
   * `character.name` (LEFT JOIN); null only for a report sent without a character. A soft-deleted
   * character (M4.11) keeps its name.
   */
  readonly characterName: string | null;
  /** The reporting character is soft-deleted (M4.11). */
  readonly characterDeleted: boolean;
}

/** M4.12: one page of the in-game inbox. */
export interface BugReportInboxFilter {
  /** Absent = every status. */
  readonly status?: BugReportStatus;
  /** Id of the last row of the previous page (keyset); absent = first page. */
  readonly before?: string;
  /** Clamped to 1–`BUG_REPORT_INBOX_MAX_LIMIT` (50). */
  readonly limit: number;
}

export interface BugReportInboxPage {
  /** Newest first (`created_at DESC, id DESC`). */
  readonly rows: BugReportInboxRecord[];
  /** True when at least one more row follows the last one. */
  readonly hasMore: boolean;
}

/** Most rows of one inbox page (= protocol `ADMIN_TOOLS_LIMITS.bugReportPageMax`). */
export const BUG_REPORT_INBOX_MAX_LIMIT = 50;

/** `limit` → an integer in 1–50 (non-numbers fall back to 1). */
export function clampInboxLimit(limit: number): number {
  if (!Number.isFinite(limit)) return 1;
  return Math.min(BUG_REPORT_INBOX_MAX_LIMIT, Math.max(1, Math.floor(limit)));
}

/** Implementations: `persistence/bug-reports.ts` (Drizzle), `persistence/memory-bug-reports.ts`. */
export interface BugReportRepository {
  /** Inserts with `status = 'new'`, `created_at = now` and returns the stored row. */
  insert(input: NewBugReportInput, now: Date): Promise<BugReportRecord>;
  /** Newest first. */
  list(filter: BugReportListFilter): Promise<BugReportRecord[]>;
  /**
   * Reports whose id starts with `reference` (lower-case hex with optional dashes, at least
   * `BUG_REPORT_REFERENCE_LENGTH` characters; anything else → `[]`). More than one row means the
   * reference is ambiguous (the CLI asks for a longer one).
   */
  findByReference(reference: string): Promise<BugReportRecord[]>;
  /**
   * `UPDATE … SET status, status_changed_at = now, version = version + 1 WHERE id = ? AND
   * version = ?`. False when the row is gone or the version changed meanwhile.
   */
  setStatus(
    id: string,
    status: BugReportStatus,
    expectedVersion: number,
    now: Date,
  ): Promise<boolean>;
  /** Retention: deletes rows with `created_at < before`; returns the number deleted. */
  deleteOlderThan(before: Date): Promise<number>;
  /** Count per status (operator overview, `reports stats`, M4.12 inbox badge). */
  countByStatus(): Promise<Record<BugReportStatus, number>>;
  /**
   * M4.12 in-game inbox: newest first (`created_at DESC, id DESC`, one direction so the keyset
   * works; the CLI `list` breaks ties by `id ASC`), rows after `before` (`(created_at, id) <` the
   * row's); an unknown, deleted or malformed `before` = `{ rows: [], hasMore: false }`. The
   * character name comes from a LEFT JOIN on `character`.
   */
  inbox(filter: BugReportInboxFilter): Promise<BugReportInboxPage>;
  /** M4.12: one report with the character name; null for a non-uuid or unknown id. */
  findById(id: string): Promise<BugReportInboxRecord | null>;
}
