/**
 * In-memory BugReportRepository (P1, docs/milestones/P1.md §4.2) with the Drizzle semantics, for
 * unit tests: newest first, reference prefix lookup (max 2 rows), optimistic `version` guard, M4.12
 * inbox (keyset `created_at DESC, id DESC`, character names from `setCharacterName`).
 */
import { randomUUID } from 'node:crypto';
import {
  BUG_REPORT_STATUSES,
  clampInboxLimit,
  type BugReportInboxRecord,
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
  /**
   * Test helper (M4.12): the name of a character (the inbox LEFT JOIN) and whether it is
   * soft-deleted (M4.11, it keeps its name); null = no such row. Unknown characters have no name.
   */
  setCharacterName(characterId: string, name: string | null, deleted?: boolean): void;
  /**
   * Test helper (M4.12): every later call of `method` rejects with a database-like error until
   * called again with `false`.
   */
  failMethod(method: keyof BugReportRepository, fail?: boolean): void;
}

/** `ORDER BY created_at DESC, id DESC` (the inbox keyset order). */
function newestFirstById(a: BugReportRecord, b: BugReportRecord): number {
  const byTime = b.createdAt.getTime() - a.createdAt.getTime();
  if (byTime !== 0) return byTime;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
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
  const names = new Map<string, string | null>();
  const deletedCharacters = new Set<string>();
  const failing = new Set<keyof BugReportRepository>();

  const failed = (method: keyof BugReportRepository): Promise<never> | null =>
    failing.has(method)
      ? Promise.reject(new Error(`memory bug report repository: ${method} failed (test)`))
      : null;

  const withName = (record: BugReportRecord): BugReportInboxRecord => ({
    ...copy(record),
    characterName: record.characterId === null ? null : (names.get(record.characterId) ?? null),
    characterDeleted: record.characterId !== null && deletedCharacters.has(record.characterId),
  });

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
      const failure = failed('setStatus');
      if (failure) return failure;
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
      const failure = failed('countByStatus');
      if (failure) return failure;
      const counts = Object.fromEntries(BUG_REPORT_STATUSES.map((status) => [status, 0])) as Record<
        BugReportStatus,
        number
      >;
      for (const row of rows) counts[row.status] += 1;
      return Promise.resolve(counts);
    },

    inbox(filter) {
      const failure = failed('inbox');
      if (failure) return failure;
      const limit = clampInboxLimit(filter.limit);
      const sorted = rows
        .filter((row) => filter.status === undefined || row.status === filter.status)
        .sort(newestFirstById);
      let start = 0;
      if (filter.before !== undefined) {
        const cursor = rows.find((row) => row.id === filter.before?.toLowerCase());
        if (!cursor) return Promise.resolve({ rows: [], hasMore: false });
        // (created_at, id) < the cursor's: everything after it in the DESC order.
        start = sorted.findIndex((row) => newestFirstById(cursor, row) < 0);
        if (start < 0) start = sorted.length;
      }
      const page = sorted.slice(start, start + limit);
      return Promise.resolve({
        rows: page.map(withName),
        hasMore: sorted.length > start + limit,
      });
    },

    findById(id) {
      const failure = failed('findById');
      if (failure) return failure;
      const row = rows.find((r) => r.id === id.toLowerCase());
      return Promise.resolve(row ? withName(row) : null);
    },

    all() {
      return rows.map(copy);
    },

    setCharacterName(characterId, name, deleted = false) {
      names.set(characterId, name);
      if (deleted) deletedCharacters.add(characterId);
      else deletedCharacters.delete(characterId);
    },

    failMethod(method, fail = true) {
      if (fail) failing.add(method);
      else failing.delete(method);
    },
  };
}
