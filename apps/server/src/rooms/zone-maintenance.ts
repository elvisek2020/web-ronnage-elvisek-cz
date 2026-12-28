/**
 * P1.2 announced maintenance at the zone room (ADR 0026, docs/milestones/P1.2.md §5.2): turns the
 * MaintenanceMonitor's open window into `server_notice` broadcasts on schedule, answers whether
 * joins are refused (4010) and starts the drain at `shutdownAt`. Like ZoneSocial it owns no
 * Colyseus objects: the room implements `ZoneMaintenanceHost`. Driven by `tick(Date.now())` from
 * every room step, so tests can drive it with fixed times: the monitor listener only records the
 * latest window, every transition happens in `tick`.
 */
import type { ServerNoticeMessage } from '@ronnage/protocol';
import { type Logger, loggableError } from '../logger';
import type { MaintenanceMonitor, MaintenanceWindowView } from '../maintenance/types';
import {
  cancelledNotice,
  closingNotice,
  reminderTimes,
  scheduledNotice,
} from '../maintenance/schedule';
import type { ServerMetrics } from '../metrics';

export interface ZoneMaintenanceDeps {
  /** Null = maintenance disabled (room fixtures without a monitor): never closed, no notices. */
  readonly monitor: MaintenanceMonitor | null;
  readonly metrics: ServerMetrics;
  readonly log: Logger;
}

/** What the zone room provides (implemented in ZoneRoom.ts). */
export interface ZoneMaintenanceHost {
  /** Sends the notice to every connected client of the room (not AOI-filtered). */
  broadcast(notice: ServerNoticeMessage): void;
  /**
   * The drain at `shutdownAt` (§5.2 "Drain"): despawn every character (lingering and reconnecting
   * ones included) with reason `shutdown`, wait for the final saves (bounded by
   * MAINTENANCE_DRAIN_TIMEOUT_S), then send `error` 4010 and close every connection. Never rejects.
   */
  drain(window: MaintenanceWindowView): Promise<void>;
}

export type ZoneMaintenancePhase = 'idle' | 'scheduled' | 'draining' | 'closed';

/** `ronnage_maintenance_state`: 0 idle, 1 scheduled, 2 draining or closed. */
const STATE_GAUGE: Record<ZoneMaintenancePhase, number> = {
  idle: 0,
  scheduled: 1,
  draining: 2,
  closed: 2,
};

/** Longer than any dropped connection is waited for (RECONNECT_WINDOW_S). */
const CANCEL_TOLD_MS = 60_000;

/** Same window for the room (id, shutdown time, reason). */
function sameWindow(a: MaintenanceWindowView | null, b: MaintenanceWindowView | null): boolean {
  if (a === null || b === null) return a === b;
  return a.id === b.id && a.shutdownAtMs === b.shutdownAtMs && a.reason === b.reason;
}

export class ZoneMaintenance {
  /** The monitor's latest window (set by the listener, consumed by `tick`). */
  private latest: MaintenanceWindowView | null;
  private current: ZoneMaintenancePhase = 'idle';
  /** The window the current phase is about (null in `idle`). */
  private active: MaintenanceWindowView | null = null;
  /** Reminder times (epoch ms, ascending) still due for `active` while scheduled. */
  private reminders: number[] = [];
  /** When the last window was cancelled. */
  private cancelledAtMs = -Infinity;
  /** Identifies the running drain, so a stale drain never flips a newer phase to `closed`. */
  private drainSeq = 0;
  private readonly unsubscribe: () => void;

  constructor(
    private readonly deps: ZoneMaintenanceDeps,
    private readonly host: ZoneMaintenanceHost,
  ) {
    this.latest = deps.monitor?.current() ?? null;
    this.unsubscribe =
      deps.monitor?.subscribe((window) => {
        this.latest = window;
      }) ?? (() => {});
    deps.metrics.maintenanceState.set(STATE_GAUGE.idle);
  }

  /** Current phase (tests, metrics). */
  get phase(): ZoneMaintenancePhase {
    return this.current;
  }

  /** Every room step: due reminders, and the drain once `nowMs >= shutdownAtMs`. */
  tick(nowMs: number): void {
    const window = this.latest;
    switch (this.current) {
      case 'idle':
        if (window) this.open(window, nowMs);
        return;
      case 'scheduled':
        this.tickScheduled(window, nowMs);
        return;
      case 'draining':
        // The drain finishes on its own; only a cancellation (window gone) interrupts the phase.
        if (!window) this.cancel(nowMs);
        return;
      case 'closed':
        if (!window) this.cancel(nowMs);
        else if (!sameWindow(window, this.active)) {
          // A new window while closed (cancelled and announced again between two polls).
          if (nowMs < window.shutdownAtMs) this.schedule(window, nowMs);
          else this.active = window;
        }
        return;
    }
  }

  /** The notice a joining client gets right after `welcome` (null = none). */
  noticeForJoin(nowMs: number): ServerNoticeMessage | null {
    if (this.current !== 'scheduled' || !this.active) return null;
    return scheduledNotice(this.active, nowMs);
  }

  /**
   * The notice for a dropped connection that came back: messages sent meanwhile are lost, and the banner counts on by itself. A cancel is
   * told only while it is fresh, because each one is a line in the chat.
   */
  noticeForReturn(nowMs: number): ServerNoticeMessage | null {
    const wasCancelled = this.current === 'idle' && nowMs - this.cancelledAtMs < CANCEL_TOLD_MS;
    return wasCancelled ? cancelledNotice() : this.noticeForJoin(nowMs);
  }

  /** True while joins must be refused with 4010 (draining or closed). */
  isClosed(nowMs: number): boolean {
    void nowMs;
    return this.current === 'draining' || this.current === 'closed';
  }

  /** Unsubscribes from the monitor (room disposal). */
  dispose(): void {
    this.unsubscribe();
  }

  private tickScheduled(window: MaintenanceWindowView | null, nowMs: number): void {
    const active = this.active;
    if (!window || !active) {
      this.cancel(nowMs);
      return;
    }
    if (!sameWindow(window, active)) {
      // Moved or replaced: announce the new time and start its reminders over.
      this.open(window, nowMs);
      return;
    }
    if (nowMs >= active.shutdownAtMs) {
      this.close(active);
      return;
    }
    const next = this.reminders[0];
    if (next === undefined || nowMs < next) return;
    // Several reminders due at once (a slow step): one notice with the current remaining time.
    this.reminders = this.reminders.filter((at) => at > nowMs);
    this.send(scheduledNotice(active, nowMs));
  }

  /** A (new) window: countdown when it lies ahead, else straight to the drain (late poll). */
  private open(window: MaintenanceWindowView, nowMs: number): void {
    if (nowMs < window.shutdownAtMs) this.schedule(window, nowMs);
    else this.close(window);
  }

  private schedule(window: MaintenanceWindowView, nowMs: number): void {
    this.active = window;
    this.reminders = reminderTimes(window, nowMs);
    this.setPhase('scheduled');
    this.send(scheduledNotice(window, nowMs));
    this.deps.log.info(
      {
        window: window.id,
        shutdownAt: new Date(window.shutdownAtMs).toISOString(),
        reminders: this.reminders.length,
      },
      'maintenance scheduled',
    );
  }

  private close(window: MaintenanceWindowView): void {
    this.active = window;
    this.reminders = [];
    this.setPhase('draining');
    this.send(closingNotice(window));
    this.deps.log.info({ window: window.id }, 'maintenance: zone closing');
    const seq = ++this.drainSeq;
    void this.host
      .drain(window)
      .catch((err: unknown) => {
        this.deps.log.error({ err: loggableError(err) }, 'maintenance drain failed');
      })
      .then(() => {
        if (this.current === 'draining' && this.drainSeq === seq) this.setPhase('closed');
      });
  }

  private cancel(nowMs: number): void {
    const window = this.active;
    this.cancelledAtMs = nowMs;
    this.active = null;
    this.reminders = [];
    this.drainSeq++;
    this.setPhase('idle');
    this.send(cancelledNotice());
    this.deps.log.info({ window: window?.id }, 'maintenance cancelled: zone open');
  }

  private setPhase(phase: ZoneMaintenancePhase): void {
    this.current = phase;
    this.deps.metrics.maintenanceState.set(STATE_GAUGE[phase]);
  }

  private send(notice: ServerNoticeMessage): void {
    this.deps.metrics.maintenanceNotices.inc({ kind: notice.kind });
    try {
      this.host.broadcast(notice);
    } catch (err) {
      this.deps.log.error(
        { err: loggableError(err), kind: notice.kind },
        'notice broadcast failed',
      );
    }
  }
}
