/**
 * M4.10 (docs/milestones/M4.10.md §8.1, ADR 0035): the automatic loot pickup preference. The
 * setting `controls.autoLoot` („Automaticky sbírat kořist“, default on) is the source of truth
 * (the server does not store it): the client sends `set_auto_loot {on}` after every `self`
 * (spawn, takeover, reconnection – the server keeps it only for the entity) and whenever the
 * setting changes. Sends stay below the server's rate limit (2/s): a change inside the gap waits
 * and only the newest value goes out; a value changed back before its send is dropped.
 * Pure (the caller passes monotonic ms and owns the timer), like `RunIntentSender`.
 */
import { Throttle } from '../input/pointer';

/** Client cap below the server's `set_auto_loot` rate limit (2/s). */
export const AUTO_LOOT_SENDS_PER_SECOND = 1.5;

export class AutoLootSender {
  private readonly throttle = new Throttle<boolean>(AUTO_LOOT_SENDS_PER_SECOND);
  /** Last value the server got (null = unknown: new room, before the first send). */
  private sent: boolean | null = null;
  private pendingValue: boolean | null = null;

  /**
   * The setting is `on` now. Returns the value to send at once, or null (unchanged, or throttled:
   * `due` returns it later). `force` re-sends an unchanged value (after `self`).
   */
  update(on: boolean, nowMs: number, force = false): boolean | null {
    if (!force && this.pendingValue === null && on === this.sent) return null;
    if (!force && this.pendingValue !== null && on === this.sent) {
      this.pendingValue = null;
      this.throttle.clear();
      return null;
    }
    const now = this.throttle.offer(on, nowMs);
    this.pendingValue = now === null ? on : null;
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

  /** The server got `on`. */
  markSent(on: boolean): void {
    this.sent = on;
    if (this.pendingValue === on) {
      this.pendingValue = null;
      this.throttle.clear();
    }
  }

  /** New room: the server-side preference is unknown until the next send. */
  reset(): void {
    this.sent = null;
    this.pendingValue = null;
    this.throttle.clear();
  }
}
