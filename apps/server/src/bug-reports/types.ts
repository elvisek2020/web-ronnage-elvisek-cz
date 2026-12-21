/**
 * Bug report contracts (P1, ADR 0019, docs/milestones/P1.md §4). FROZEN for the build phase: the
 * bug report writer implements the repository (Drizzle + memory), the service, the route and the
 * operator CLI against these types.
 */
import type { BugReportCategory, ClientErrorEntry } from '@ronnage/protocol';
import type { BugReportStatus } from '../persistence/schema';

export type { BugReportStatus } from '../persistence/schema';
export { BUG_REPORT_STATUSES } from '../persistence/schema';

/** What the service inserts (texts already redacted, user agent truncated, character verified). */
export interface NewBugReportInput {
  readonly accountId: string;
  /** Null unless the character belongs to the account (`CharacterRepository.findOwned`). */
  readonly characterId: string | null;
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
  /** Count per status (operator overview, `reports stats`). */
  countByStatus(): Promise<Record<BugReportStatus, number>>;
}
