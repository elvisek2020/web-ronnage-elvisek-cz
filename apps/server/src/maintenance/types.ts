/**
 * P1.2 announced maintenance (ADR 0026, docs/milestones/P1.2.md §4–§5): contracts shared by the
 * repository (persistence/maintenance.ts, memory-maintenance.ts), the monitor (monitor.ts), the
 * zone room (rooms/zone-maintenance.ts), the HTTP meta and the operator CLI (cli/maintenance*.ts).
 */
import type { MaintenanceInfo, MaintenanceReason } from '@ronnage/protocol';

/** One row of `maintenance_window`. */
export interface MaintenanceWindowRecord {
  readonly id: string;
  readonly shutdownAt: Date;
  readonly reason: MaintenanceReason | null;
  readonly announcedAt: Date;
  /** `cli[:<operator>]` (same label format as the moderation CLI audit). */
  readonly announcedBy: string;
  readonly cancelledAt: Date | null;
  readonly cancelledBy: string | null;
  readonly completedAt: Date | null;
}

/** Derived state of a row: open = neither cancelled nor completed (at most one row is open). */
export type MaintenanceWindowStatus = 'open' | 'cancelled' | 'completed';

export function maintenanceWindowStatus(window: MaintenanceWindowRecord): MaintenanceWindowStatus {
  if (window.cancelledAt !== null) return 'cancelled';
  if (window.completedAt !== null) return 'completed';
  return 'open';
}

export interface AnnounceMaintenanceInput {
  readonly shutdownAt: Date;
  readonly reason: MaintenanceReason | null;
  readonly announcedBy: string;
}

export type AnnounceMaintenanceResult =
  | { readonly ok: true; readonly window: MaintenanceWindowRecord }
  /** Another window is open (the partial unique index); `window` is that one. */
  | {
      readonly ok: false;
      readonly error: 'already_open';
      readonly window: MaintenanceWindowRecord;
    };

/**
 * Storage of maintenance windows (§4.2). Drizzle: `createMaintenanceRepository(db)`; memory:
 * `createMemoryMaintenanceRepository(options?: {generateId?})` with the same semantics (tests, room
 * fixtures); every method takes `now`, so the repository needs no clock.
 */
export interface MaintenanceRepository {
  /** The open window (cancelled_at and completed_at null), or null. */
  open(): Promise<MaintenanceWindowRecord | null>;
  /**
   * Inserts a new open window. Lead-time bounds (`MAINTENANCE_LIMITS`) are checked by the CLI, not
   * here. A concurrent or existing open window → `already_open` (unique violation 23505 mapped, never
   * thrown).
   */
  announce(input: AnnounceMaintenanceInput, now: Date): Promise<AnnounceMaintenanceResult>;
  /** Cancels the open window (`cancelled_at = now`, `cancelled_by`); null when none is open. */
  cancel(cancelledBy: string, now: Date): Promise<MaintenanceWindowRecord | null>;
  /**
   * Completes the open window when its `shutdown_at <= now` (`completed_at = now`) and returns it;
   * null when there is none or it lies in the future. Called once by every server start: a fresh
   * process after the shutdown time means the maintenance is over.
   */
  completeDue(now: Date): Promise<MaintenanceWindowRecord | null>;
  /** Newest first (by `announced_at`), at most `limit` rows (CLI `status`/`history`). */
  list(limit: number): Promise<MaintenanceWindowRecord[]>;
}

/** What the running server knows about the open window (epoch ms, from the last poll). */
export interface MaintenanceWindowView {
  readonly id: string;
  readonly shutdownAtMs: number;
  readonly reason: MaintenanceReason | null;
  readonly announcedAtMs: number;
}

export type MaintenanceListener = (window: MaintenanceWindowView | null) => void;

/**
 * Process-wide view of the open maintenance window (one instance, like CharacterSaveBarrier),
 * shared by the zone room (notices, join refusal, drain) and `GET /api/meta` (§5.1).
 */
export interface MaintenanceMonitor {
  /**
   * `repository.completeDue(now)` (log info when a window was completed), first poll, then a poll
   * every `intervalMs` (timer `unref`ed). Never rejects (a failed poll is logged and counted as
   * `maintenancePolls{result="error"}`; the last known window stays).
   */
  start(): Promise<void>;
  /** Stops the timer (shutdown). Idempotent. */
  stop(): void;
  /** Polls now (tests, CLI-driven E2E); resolves after listeners ran. Never rejects. */
  pollNow(): Promise<void>;
  /** The open window from the last successful poll, or null. */
  current(): MaintenanceWindowView | null;
  /** True when a window is open and `nowMs >= shutdownAtMs` (joins are refused with 4010). */
  isClosed(nowMs: number): boolean;
  /** `MetaResponse.maintenance` for `nowMs` (null = no open window). */
  info(nowMs: number): MaintenanceInfo | null;
  /**
   * Called after a poll changed the open window (new id, changed shutdown time or reason, or gone).
   * Returns the unsubscribe function.
   */
  subscribe(listener: MaintenanceListener): () => void;
}
