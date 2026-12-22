/**
 * Drizzle implementation of MaintenanceRepository (P1.2, docs/milestones/P1.2.md §4.2, ADR 0026).
 * Semantics are documented on the interface in maintenance/types.ts.
 *
 * "At most one open window" is enforced by the partial unique index
 * `maintenance_window_one_open_idx` (on `(true)` where neither cancelled nor completed): two
 * concurrent `announce` calls race on that index and exactly one wins; the loser gets SQLSTATE
 * 23505, which is mapped to `already_open` (never thrown).
 *
 * Errors other than that propagate unchanged. Drizzle's query errors carry the bound parameters
 * (only times and operator labels here), so the CLI prints `safeErrorMessage` anyway.
 */
import { and, desc, isNull, lte } from 'drizzle-orm';
import type {
  AnnounceMaintenanceResult,
  MaintenanceRepository,
  MaintenanceWindowRecord,
} from '../maintenance/types';
import type { Db } from './db';
import { isUniqueViolation } from './pg-errors';
import { maintenanceWindow, type MaintenanceWindow } from './schema';

/** Bounds of `MaintenanceRepository.list(limit)` (clamped). */
export const MAINTENANCE_LIST_MAX_LIMIT = 100;

/** The partial unique index that allows at most one open window (migration 0008). */
export const MAINTENANCE_ONE_OPEN_INDEX = 'maintenance_window_one_open_idx';

/**
 * Insert attempts of `announce`: a unique violation whose open window is already gone when it is
 * read back (a cancel raced the announce) is retried once.
 */
const ANNOUNCE_ATTEMPTS = 2;

/** `limit` → an integer in 1–`MAINTENANCE_LIST_MAX_LIMIT` (non-numbers fall back to 1). */
export function clampMaintenanceListLimit(limit: number): number {
  if (!Number.isFinite(limit)) return 1;
  return Math.min(MAINTENANCE_LIST_MAX_LIMIT, Math.max(1, Math.floor(limit)));
}

function toRecord(row: MaintenanceWindow): MaintenanceWindowRecord {
  return {
    id: row.id,
    shutdownAt: row.shutdownAt,
    reason: row.reason ?? null,
    announcedAt: row.announcedAt,
    announcedBy: row.announcedBy,
    cancelledAt: row.cancelledAt,
    cancelledBy: row.cancelledBy,
    completedAt: row.completedAt,
  };
}

/** SQL condition of the open window (the predicate of the partial unique index). */
const isOpen = () =>
  and(isNull(maintenanceWindow.cancelledAt), isNull(maintenanceWindow.completedAt));

export function createMaintenanceRepository(db: Db): MaintenanceRepository {
  async function open(): Promise<MaintenanceWindowRecord | null> {
    const [row] = await db.select().from(maintenanceWindow).where(isOpen()).limit(1);
    return row ? toRecord(row) : null;
  }

  return {
    open,

    async announce(input, now): Promise<AnnounceMaintenanceResult> {
      let lastError: unknown = null;
      for (let attempt = 0; attempt < ANNOUNCE_ATTEMPTS; attempt++) {
        try {
          const [row] = await db
            .insert(maintenanceWindow)
            .values({
              shutdownAt: input.shutdownAt,
              reason: input.reason,
              announcedAt: now,
              announcedBy: input.announcedBy,
            })
            .returning();
          if (!row) throw new Error('maintenance_window insert returned no row');
          return { ok: true, window: toRecord(row) };
        } catch (error) {
          if (!isUniqueViolation(error, MAINTENANCE_ONE_OPEN_INDEX)) throw error;
          lastError = error;
          const existing = await open();
          if (existing !== null) return { ok: false, error: 'already_open', window: existing };
        }
      }
      throw lastError;
    },

    async cancel(cancelledBy, now) {
      const [row] = await db
        .update(maintenanceWindow)
        .set({ cancelledAt: now, cancelledBy })
        .where(isOpen())
        .returning();
      return row ? toRecord(row) : null;
    },

    async completeDue(now) {
      const [row] = await db
        .update(maintenanceWindow)
        .set({ completedAt: now })
        .where(and(isOpen(), lte(maintenanceWindow.shutdownAt, now)))
        .returning();
      return row ? toRecord(row) : null;
    },

    async list(limit) {
      const rows = await db
        .select()
        .from(maintenanceWindow)
        .orderBy(desc(maintenanceWindow.announcedAt), desc(maintenanceWindow.id))
        .limit(clampMaintenanceListLimit(limit));
      return rows.map(toRecord);
    },
  };
}
