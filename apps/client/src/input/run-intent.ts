/**
 * M4.5 (docs/milestones/M4.5.md §7.6, ADR 0016): client side of the run intent. The effective run
 * state (`effectiveRun`) goes to the server as `set_run {run}` whenever it changes, coalesced to at
 * most `RUN_SENDS_PER_SECOND` (below the server's 4/s; the latest value wins), and again after every
 * `self` (spawn, takeover, reconnect: the server does not persist the intent). Every `move_to`
 * carries `run` too, which counts as sent. Pure: time is passed in.
 */
import { Throttle } from './pointer';

/** Client cap below the server's `set_run` rate limit (4/s). */
export const RUN_SENDS_PER_SECOND = 3;

export class RunIntentSender {
  private readonly throttle = new Throttle<boolean>(RUN_SENDS_PER_SECOND);
  /** Last value the server got (null = unknown: new room, before the first send). */
  private sent: boolean | null = null;
  private pendingValue: boolean | null = null;

  /**
   * The effective run state is `run` now. Returns the value to send at once, or null (unchanged,
   * or throttled: then `due` returns it later). `force` re-sends an unchanged value (after `self`).
   */
  update(run: boolean, nowMs: number, force = false): boolean | null {
    if (!force && this.pendingValue === null && run === this.sent) return null;
    if (!force && this.pendingValue !== null && run === this.sent) {
      // Changed and changed back before the pending send: nothing to tell the server.
      this.pendingValue = null;
      this.throttle.clear();
      return null;
    }
    const now = this.throttle.offer(run, nowMs);
    this.pendingValue = now === null ? run : null;
    return now;
  }

  /** The pending value if its time has come, else null. */
  due(nowMs: number): boolean | null {
    const value = this.throttle.due(nowMs);
    if (value !== null) this.pendingValue = null;
    return value;
  }

  /** Milliseconds until the pending value is due; null when nothing is pending. */
  nextDueInMs(nowMs: number): number | null {
    return this.throttle.nextDueInMs(nowMs);
  }

  /** The server got `run` (a `set_run` went out, or a `move_to` carried it). */
  markSent(run: boolean): void {
    this.sent = run;
    if (this.pendingValue === run) {
      this.pendingValue = null;
      this.throttle.clear();
    }
  }

  /** New room: the server-side intent is unknown until the next send. */
  reset(): void {
    this.sent = null;
    this.pendingValue = null;
    this.throttle.clear();
  }
}
