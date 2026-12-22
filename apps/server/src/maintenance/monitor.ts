/**
 * P1.2 maintenance monitor (ADR 0026, docs/milestones/P1.2.md §5.1): polls the open
 * `maintenance_window` row every MAINTENANCE_POLL_INTERVAL_S and tells the zone room and the HTTP
 * meta about it. One instance per process (index.ts), like the moderation poll it copies: the
 * operator CLI writes the table, this reads it. Never rejects: a failed poll keeps the last known
 * window (logged, `maintenancePolls{result="error"}`).
 */
import type { MaintenanceInfo } from '@ronnage/protocol';
import { type Logger, loggableError } from '../logger';
import type { ServerMetrics } from '../metrics';
import type {
  MaintenanceListener,
  MaintenanceMonitor,
  MaintenanceRepository,
  MaintenanceWindowRecord,
  MaintenanceWindowView,
} from './types';

export interface MaintenanceMonitorDeps {
  readonly repository: MaintenanceRepository;
  /** MAINTENANCE_POLL_INTERVAL_S × 1000; 0 = no timer (start still runs completeDue + one poll). */
  readonly intervalMs: number;
  /** Wall clock in epoch ms. */
  readonly now: () => number;
  readonly logger: Logger;
  readonly metrics: ServerMetrics;
}

function viewOf(record: MaintenanceWindowRecord): MaintenanceWindowView {
  return {
    id: record.id,
    shutdownAtMs: record.shutdownAt.getTime(),
    reason: record.reason,
    announcedAtMs: record.announcedAt.getTime(),
  };
}

/** Same open window as far as players are concerned (id, shutdown time, reason). */
function sameWindow(a: MaintenanceWindowView | null, b: MaintenanceWindowView | null): boolean {
  if (a === null || b === null) return a === b;
  return a.id === b.id && a.shutdownAtMs === b.shutdownAtMs && a.reason === b.reason;
}

export function createMaintenanceMonitor(deps: MaintenanceMonitorDeps): MaintenanceMonitor {
  const { repository, metrics, logger } = deps;
  const log = logger.child({ component: 'maintenance' });
  const listeners = new Set<MaintenanceListener>();
  let window: MaintenanceWindowView | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let stopped = false;
  /** The poll in progress, and the one queued behind it (at most one). */
  let running: Promise<void> | null = null;
  let queued: Promise<void> | null = null;

  const notify = (next: MaintenanceWindowView | null): void => {
    for (const listener of [...listeners]) {
      try {
        listener(next);
      } catch (err) {
        log.error({ err: loggableError(err) }, 'maintenance listener failed');
      }
    }
  };

  const pollOnce = async (): Promise<void> => {
    let next: MaintenanceWindowView | null;
    try {
      const record = await repository.open();
      next = record ? viewOf(record) : null;
      metrics.maintenancePolls.inc({ result: 'ok' });
    } catch (err) {
      metrics.maintenancePolls.inc({ result: 'error' });
      log.warn({ err: loggableError(err) }, 'maintenance poll failed');
      return;
    }
    if (sameWindow(window, next)) return;
    const previous = window;
    window = next;
    log.info(
      {
        id: next?.id ?? previous?.id,
        shutdownAt: next ? new Date(next.shutdownAtMs).toISOString() : null,
        reason: next?.reason ?? null,
      },
      next ? 'maintenance window open' : 'maintenance window ended',
    );
    notify(next);
  };

  const run = (): Promise<void> => {
    const current = pollOnce().finally(() => {
      if (running === current) running = null;
    });
    running = current;
    return current;
  };

  const pollNow = (): Promise<void> => {
    if (!running) return run();
    // A poll is in flight: wait for it, then run exactly one more (its result may be stale).
    if (!queued) {
      const after = running.then(() => {
        queued = null;
        return run();
      });
      queued = after;
    }
    return queued;
  };

  return {
    async start() {
      try {
        const completed = await repository.completeDue(new Date(deps.now()));
        if (completed) {
          log.info(
            { id: completed.id, shutdownAt: completed.shutdownAt.toISOString() },
            'maintenance window completed by server start',
          );
        }
      } catch (err) {
        log.error({ err: loggableError(err) }, 'completing a due maintenance window failed');
      }
      await pollNow();
      if (deps.intervalMs > 0 && !stopped && timer === null) {
        // The timer never overlaps polls: a tick during a running poll is skipped.
        timer = setInterval(() => {
          if (!running) void run();
        }, deps.intervalMs);
        timer.unref();
      }
    },
    stop() {
      stopped = true;
      if (timer !== null) clearInterval(timer);
      timer = null;
    },
    pollNow,
    current: () => window,
    isClosed: (nowMs) => window !== null && nowMs >= window.shutdownAtMs,
    info(nowMs): MaintenanceInfo | null {
      if (window === null) return null;
      return {
        shutdownAt: Math.max(0, Math.round(window.shutdownAtMs)),
        remainingMs: Math.max(0, Math.round(window.shutdownAtMs - nowMs)),
        reason: window.reason,
        closed: nowMs >= window.shutdownAtMs,
      };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
