/**
 * M6.5 (docs/modules/walkers.md „Hodiny“): the time of the server, out of messages that say it and come late by different
 * amounts. The one that came quickest is the nearest to the truth, so a later message only counts when it says a later time
 * than the known clock. A small correction glides in, or the people on the roads and the sun would jump. Pure.
 */

/** Two clocks of computers drift apart by less than this share: so much later the known time may be wrong by now. */
const DRIFT = 1e-4;
/** A correction up to `JUMP_MS` comes at this share of the time: 100 ms in 0.4 s. */
const GLIDE = 0.25;
const JUMP_MS = 2_000;
/** `Date.now()` against the clock that only counts on (`performance.now()`): a step this large, somebody set the computer's clock. */
const SET_MS = 250;

export class ServerClock {
  /** Server time minus the time of this computer, as it is known and when it was heard. */
  private known: { offsetMs: number; atMs: number } | null = null;
  /** Where the glide to the known offset began. */
  private from = { offsetMs: 0, atMs: 0 };
  /** `Date.now()` minus the counting clock, when it was looked at last. */
  private apartMs: number | null = null;

  /**
   * Looks whether the clock of this computer was set since the last call; then everything known moves with it, or the world would
   * jump and, after a step forward, no message could set it right (each would only look late). After a sleep the counting clock may
   * have stood still: the world is late then until the next message or `walkers` after the reconnection.
   */
  check(nowMs: number, countingMs: number): void {
    const apartMs = nowMs - countingMs;
    const byMs = apartMs - (this.apartMs ?? apartMs);
    this.apartMs = apartMs;
    if (Math.abs(byMs) < SET_MS || !this.known) return;
    const moved = ({ offsetMs, atMs }: { offsetMs: number; atMs: number }) => ({
      offsetMs: offsetMs - byMs,
      atMs: atMs + byMs,
    });
    this.known = moved(this.known);
    this.from = moved(this.from);
  }

  /**
   * A message with the time `worldMs` came at `receivedAtMs` (`Date.now()`). `anew` = the server set its clock (`walkers`):
   * forget what was known.
   */
  hear(worldMs: number, receivedAtMs: number, anew = false): void {
    const offsetMs = worldMs - receivedAtMs;
    const { known } = this;
    if (known && !anew) {
      const least = known.offsetMs - Math.max(0, receivedAtMs - known.atMs) * DRIFT;
      if (offsetMs <= least) return;
    }
    const shown = known ? this.offsetAt(receivedAtMs) : offsetMs;
    this.from = {
      offsetMs: Math.abs(offsetMs - shown) > JUMP_MS ? offsetMs : shown,
      atMs: receivedAtMs,
    };
    this.known = { offsetMs, atMs: receivedAtMs };
  }

  /** What to add to `Date.now()`; 0 = the server has not said its time. */
  offsetAt(nowMs: number): number {
    if (!this.known) return 0;
    const { offsetMs, atMs } = this.from;
    const most = Math.max(0, nowMs - atMs) * GLIDE;
    return offsetMs + Math.max(-most, Math.min(most, this.known.offsetMs - offsetMs));
  }
}
