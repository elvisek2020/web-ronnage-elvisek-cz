/**
 * Drizzle implementation of BugReportRepository (P1, docs/milestones/P1.md §4.2, ADR 0019).
 * Semantics are documented on the interface in bug-reports/types.ts.
 */
import type { BugReportCategory, ClientErrorEntry } from '@ronnage/protocol';
import { and, asc, count, desc, eq, lt, sql } from 'drizzle-orm';
import {
  BUG_REPORT_STATUSES,
  type BugReportRecord,
  type BugReportRepository,
  type BugReportStatus,
} from '../bug-reports/types';
import type { Db } from './db';
import { isUuid } from './pg-errors';
import { bugReport, type BugReport } from './schema';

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
    clientErrors: row.clientErrors as ClientErrorEntry[],
    status: row.status,
    createdAt: row.createdAt,
    statusChangedAt: row.statusChangedAt,
    version: row.version,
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
