/**
 * Drizzle implementation of BugReportRepository (P1, docs/milestones/P1.md §4.2, ADR 0019).
 * Semantics are documented on the interface in bug-reports/types.ts.
 */
import type { BugReportCategory, ClientErrorEntry } from '@ronnage/protocol';
import { and, asc, count, desc, eq, lt, sql } from 'drizzle-orm';
import {
  BUG_REPORT_STATUSES,
  clampInboxLimit,
  type BugReportInboxRecord,
  type BugReportRecord,
  type BugReportRepository,
  type BugReportStatus,
} from '../bug-reports/types';
import type { Db } from './db';
import { isUuid } from './pg-errors';
import { bugReport, character, type BugReport } from './schema';

/** Bounds of `BugReportListFilter.limit`. */
export const BUG_REPORT_LIST_MAX_LIMIT = 500;

/** A report reference: lower-case hex with optional dashes, 8–36 characters (an id prefix). */
const REFERENCE_PATTERN = /^[0-9a-f-]{8,36}$/;

/** Rows `findByReference` returns at most (two are enough to detect an ambiguous prefix). */
const REFERENCE_MATCH_LIMIT = 2;

/**
 * Lower-cases and validates a reference; null for anything that is not an id prefix (so no LIKE
 * wildcard can ever reach the query).
 */
export function normalizeReference(reference: string): string | null {
  const value = reference.trim().toLowerCase();
  return REFERENCE_PATTERN.test(value) ? value : null;
}

/** `limit` → an integer in 1–500 (non-numbers fall back to 1). */
export function clampListLimit(limit: number): number {
  if (!Number.isFinite(limit)) return 1;
  return Math.min(BUG_REPORT_LIST_MAX_LIMIT, Math.max(1, Math.floor(limit)));
}

function toRecord(row: BugReport): BugReportRecord {
  return {
    id: row.id,
    accountId: row.accountId,
    characterId: row.characterId,
    category: row.category as BugReportCategory | null,
    description: row.description,
    clientVersion: row.clientVersion,
    serverVersion: row.serverVersion,
    zoneId: row.zoneId,
    posX: row.posX,
    posZ: row.posZ,
    userAgent: row.userAgent,
    viewportWidth: row.viewportWidth,
    viewportHeight: row.viewportHeight,
    performance: row.performance,
    characterLevel: row.characterLevel,
    characterClass: row.characterClass,
    view: row.view,
    clientErrors: row.clientErrors as ClientErrorEntry[],
    status: row.status,
    createdAt: row.createdAt,
    statusChangedAt: row.statusChangedAt,
    version: row.version,
  };
}

/** The report columns plus the reporting character's current name (M4.12 inbox). */
const inboxColumns = {
  report: bugReport,
  characterName: character.name,
  characterDeletedAt: character.deletedAt,
};

function toInboxRecord(row: {
  report: BugReport;
  characterName: string | null;
  characterDeletedAt: Date | null;
}): BugReportInboxRecord {
  return {
    ...toRecord(row.report),
    characterName: row.characterName,
    characterDeleted: row.characterDeletedAt !== null,
  };
}

export function createBugReportRepository(db: Db): BugReportRepository {
  return {
    async insert(input, now) {
      const [row] = await db
        .insert(bugReport)
        .values({
          accountId: input.accountId,
          characterId: input.characterId,
          category: input.category,
          description: input.description,
          clientVersion: input.clientVersion,
          serverVersion: input.serverVersion,
          zoneId: input.zoneId,
          posX: input.posX,
          posZ: input.posZ,
          userAgent: input.userAgent,
          viewportWidth: input.viewportWidth,
          viewportHeight: input.viewportHeight,
          performance: input.performance,
          characterLevel: input.characterLevel,
          characterClass: input.characterClass,
          view: input.view,
          clientErrors: input.clientErrors.map((entry) => ({ ...entry })),
          createdAt: now,
        })
        .returning();
      if (!row) throw new Error('bug report insert returned no row');
      return toRecord(row);
    },

    async list(filter) {
      const rows = await db
        .select()
        .from(bugReport)
        .where(filter.status === undefined ? undefined : eq(bugReport.status, filter.status))
        .orderBy(desc(bugReport.createdAt), asc(bugReport.id))
        .limit(clampListLimit(filter.limit));
      return rows.map(toRecord);
    },

    async findByReference(reference) {
      const prefix = normalizeReference(reference);
      if (prefix === null) return [];
      const rows = await db
        .select()
        .from(bugReport)
        .where(sql`${bugReport.id}::text like ${prefix + '%'}`)
        .orderBy(desc(bugReport.createdAt), asc(bugReport.id))
        .limit(REFERENCE_MATCH_LIMIT);
      return rows.map(toRecord);
    },

    async setStatus(id, status, expectedVersion, now) {
      if (!isUuid(id)) return false;
      const updated = await db
        .update(bugReport)
        .set({ status, statusChangedAt: now, version: sql`${bugReport.version} + 1` })
        .where(and(eq(bugReport.id, id), eq(bugReport.version, expectedVersion)))
        .returning({ id: bugReport.id });
      return updated.length === 1;
    },

    async deleteOlderThan(before) {
      const result = await db.delete(bugReport).where(lt(bugReport.createdAt, before));
      return result.rowCount ?? 0;
    },

    async inbox(filter) {
      const limit = clampInboxLimit(filter.limit);
      if (filter.before !== undefined && !isUuid(filter.before))
        return { rows: [], hasMore: false };
      // A soft-deleted character (M4.11) keeps its name here: staff see who wrote the report.
      const rows = await db
        .select(inboxColumns)
        .from(bugReport)
        .leftJoin(character, eq(character.id, bugReport.characterId))
        .where(
          and(
            filter.status === undefined ? undefined : eq(bugReport.status, filter.status),
            // Row comparison against the cursor row, read in SQL (keeps the microseconds of
            // `created_at`); an unknown cursor makes the subquery NULL, so no row matches.
            filter.before === undefined
              ? undefined
              : sql`(${bugReport.createdAt}, ${bugReport.id}) < (select c.created_at, c.id from bug_report c where c.id = ${filter.before}::uuid)`,
          ),
        )
        .orderBy(desc(bugReport.createdAt), desc(bugReport.id))
        .limit(limit + 1);
      return { rows: rows.slice(0, limit).map(toInboxRecord), hasMore: rows.length > limit };
    },

    async findById(id) {
      if (!isUuid(id)) return null;
      const [row] = await db
        .select(inboxColumns)
        .from(bugReport)
        .leftJoin(character, eq(character.id, bugReport.characterId))
        .where(eq(bugReport.id, id.toLowerCase()))
        .limit(1);
      return row ? toInboxRecord(row) : null;
    },

    async countByStatus() {
      const rows = await db
        .select({ status: bugReport.status, n: count() })
        .from(bugReport)
        .groupBy(bugReport.status);
      const counts = Object.fromEntries(BUG_REPORT_STATUSES.map((status) => [status, 0])) as Record<
        BugReportStatus,
        number
      >;
      for (const row of rows) {
        if ((BUG_REPORT_STATUSES as readonly string[]).includes(row.status)) {
          counts[row.status] = Number(row.n);
        }
      }
      return counts;
    },
  };
}
