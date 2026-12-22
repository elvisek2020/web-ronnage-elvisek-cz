/**
 * In-memory MaintenanceRepository (P1.2, docs/milestones/P1.2.md §4.2) with the Drizzle semantics,
 * for unit, CLI and room tests: at most one open window (`already_open` with that window), cancel
 * and completeDue only touch the open one, `list` newest first (ties by id descending) and clamped
 * to 1–100. `failNext(error)` makes the next repository call reject once.
 */
import { randomUUID } from 'node:crypto';
import {
  maintenanceWindowStatus,
  type MaintenanceRepository,
  type MaintenanceWindowRecord,
} from '../maintenance/types';
import { clampMaintenanceListLimit } from './maintenance';

export interface MemoryMaintenanceRepository extends MaintenanceRepository {
  /** Test helper: every stored row, oldest first. */
  all(): MaintenanceWindowRecord[];
  /** Test hook: the next `open()`/`announce()`/… call rejects with this error (once). */
  failNext(error: Error): void;
}

export interface MemoryMaintenanceOptions {
  /** Test hook: id of the next inserted row (default `randomUUID`). */
  readonly generateId?: () => string;
}

const copyDate = (date: Date | null): Date | null => (date === null ? null : new Date(date));

function copy(record: MaintenanceWindowRecord): MaintenanceWindowRecord {
  return {
    ...record,
    shutdownAt: new Date(record.shutdownAt),
    announcedAt: new Date(record.announcedAt),
    cancelledAt: copyDate(record.cancelledAt),
    completedAt: copyDate(record.completedAt),
  };
}

/** Same order as `ORDER BY announced_at DESC, id DESC`. */
function newestFirst(a: MaintenanceWindowRecord, b: MaintenanceWindowRecord): number {
  const byTime = b.announcedAt.getTime() - a.announcedAt.getTime();
  if (byTime !== 0) return byTime;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

export function createMemoryMaintenanceRepository(
  options: MemoryMaintenanceOptions = {},
): MemoryMaintenanceRepository {
  const generateId = options.generateId ?? randomUUID;
  /** Insertion order = oldest first. */
  const rows: MaintenanceWindowRecord[] = [];
  let pendingFailure: Error | null = null;

  /** Runs `body` unless a failure is pending (then rejects with it, once). */
  function call<T>(body: () => T): Promise<T> {
    if (pendingFailure !== null) {
      const error = pendingFailure;
      pendingFailure = null;
      return Promise.reject(error);
    }
    try {
      return Promise.resolve(body());
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }

  const openIndex = () => rows.findIndex((row) => maintenanceWindowStatus(row) === 'open');

  function update(
    index: number,
    patch: Partial<MaintenanceWindowRecord>,
  ): MaintenanceWindowRecord | null {
    const current = rows[index];
    if (current === undefined) return null;
    const next: MaintenanceWindowRecord = { ...current, ...patch };
    rows[index] = next;
    return copy(next);
  }

  return {
    open: () =>
      call(() => {
        const row = rows[openIndex()];
        return row ? copy(row) : null;
      }),

    announce: (input, now) =>
      call(() => {
        const existing = rows[openIndex()];
        if (existing) return { ok: false, error: 'already_open', window: copy(existing) } as const;
        const record: MaintenanceWindowRecord = {
          id: generateId(),
          shutdownAt: new Date(input.shutdownAt),
          reason: input.reason,
          announcedAt: new Date(now),
          announcedBy: input.announcedBy,
          cancelledAt: null,
          cancelledBy: null,
          completedAt: null,
        };
        rows.push(record);
        return { ok: true, window: copy(record) } as const;
      }),

    cancel: (cancelledBy, now) =>
      call(() => update(openIndex(), { cancelledAt: new Date(now), cancelledBy })),

    completeDue: (now) =>
      call(() => {
        const index = openIndex();
        const row = rows[index];
        if (!row || row.shutdownAt.getTime() > now.getTime()) return null;
        return update(index, { completedAt: new Date(now) });
      }),

    list: (limit) =>
      call(() => [...rows].sort(newestFirst).slice(0, clampMaintenanceListLimit(limit)).map(copy)),

    all: () => rows.map(copy),

    failNext(error) {
      pendingFailure = error;
    },
  };
}
