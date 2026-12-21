/**
 * In-memory BugReportRepository (P1, docs/milestones/P1.md §4.2) with the Drizzle semantics, for
 * unit tests: newest first, reference prefix lookup (max 2 rows), optimistic `version` guard.
 */
import { randomUUID } from 'node:crypto';
import {
  BUG_REPORT_STATUSES,
  type BugReportRecord,
  type BugReportRepository,
  type BugReportStatus,
} from '../bug-reports/types';
import { clampListLimit, normalizeReference } from './bug-reports';
import type { MemoryRepositoryOptions } from './memory';

export interface MemoryBugReportOptions extends MemoryRepositoryOptions {
  /** Test hook: id of the next inserted row (default `randomUUID`), e.g. to build an ambiguous prefix. */
  generateId?: () => string;
}

export interface MemoryBugReportRepository extends BugReportRepository {
  /** Test helper: every stored row, oldest first. */
  all(): BugReportRecord[];
}

/** Same order as `ORDER BY created_at DESC, id`. */
function newestFirst(a: BugReportRecord, b: BugReportRecord): number {
  const byTime = b.createdAt.getTime() - a.createdAt.getTime();
  if (byTime !== 0) return byTime;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function copy(record: BugReportRecord): BugReportRecord {
  return {
    ...record,
    createdAt: new Date(record.createdAt.getTime()),
    statusChangedAt:
      record.statusChangedAt === null ? null : new Date(record.statusChangedAt.getTime()),
    clientErrors: record.clientErrors.map((entry) => ({ ...entry })),
  };
}

export function createMemoryBugReportRepository(
  options: MemoryBugReportOptions = {},
): MemoryBugReportRepository {
  // `insert` receives its timestamp explicitly; `now` is accepted for symmetry with the other
  // memory repositories.
  const generateId = options.generateId ?? randomUUID;
  /** Insertion order = oldest first. */
  const rows: BugReportRecord[] = [];

  return {
    insert(input, now) {
      const record: BugReportRecord = {
        ...input,
        clientErrors: input.clientErrors.map((entry) => ({ ...entry })),
        id: generateId(),
        status: 'new',
        createdAt: new Date(now.getTime()),
        statusChangedAt: null,
        version: 1,
      };
      rows.push(record);
      return Promise.resolve(copy(record));
    },

    list(filter) {
      const limit = clampListLimit(filter.limit);
      const matching = rows.filter(
        (row) => filter.status === undefined || row.status === filter.status,
      );
      return Promise.resolve(matching.sort(newestFirst).slice(0, limit).map(copy));
    },

    findByReference(reference) {
      const prefix = normalizeReference(reference);
      if (prefix === null) return Promise.resolve([]);
      const matching = rows.filter((row) => row.id.startsWith(prefix));
      return Promise.resolve(matching.sort(newestFirst).slice(0, 2).map(copy));
    },

    setStatus(id, status, expectedVersion, now) {
      if (!BUG_REPORT_STATUSES.includes(status)) {
        return Promise.reject(new Error(`invalid bug report status: ${String(status)}`));
      }
      const index = rows.findIndex((row) => row.id === id);
      const row = rows[index];
      if (!row || row.version !== expectedVersion) return Promise.resolve(false);
      rows[index] = {
        ...row,
        status,
        statusChangedAt: new Date(now.getTime()),
        version: row.version + 1,
      };
      return Promise.resolve(true);
    },

    deleteOlderThan(before) {
      const limit = before.getTime();
      let deleted = 0;
      for (let index = rows.length - 1; index >= 0; index--) {
        if (rows[index]!.createdAt.getTime() < limit) {
          rows.splice(index, 1);
          deleted += 1;
        }
      }
      return Promise.resolve(deleted);
    },

    countByStatus() {
      const counts = Object.fromEntries(BUG_REPORT_STATUSES.map((status) => [status, 0])) as Record<
        BugReportStatus,
        number
      >;
      for (const row of rows) counts[row.status] += 1;
      return Promise.resolve(counts);
    },

    all() {
      return rows.map(copy);
    },
  };
}
