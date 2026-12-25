/**
 * R2.1: how long a word takes to the server and back, for the filling of the marks (docs/milestones/R2.md §6). A few
 * protocol pings (no message of the game), the middle one counts; `?lag=` is in them.
 */
/** One every so often is enough: a line changes slowly. */
const EVERY_MS = 5000;
/** The first ones come close together, so that one bad answer does not stand alone. */
const FIRST_MS = 500;
const KEPT = 5;
/** Nothing was measured yet: an ordinary line. */
const USUAL_MS = 100;
/** `balance.marks` counts on 200; behind this the filling would be over before it began. */
export const MAX_ROUND_TRIP_MS = 300;

export class RoundTrip {
  private readonly last: number[] = [];
  private nextAtMs = 0;

  constructor(private readonly ping: (answer: (ms: number) => void) => void) {}

  /** Held in 0-300 ms. */
  get ms(): number {
    if (this.last.length === 0) return USUAL_MS;
    const middle = [...this.last].sort((a, b) => a - b)[Math.floor(this.last.length / 2)]!;
    return Math.min(middle, MAX_ROUND_TRIP_MS);
  }

  /** Every frame: asks when it is time to. */
  update(nowMs: number): void {
    if (nowMs < this.nextAtMs) return;
    this.nextAtMs = nowMs + (this.last.length < KEPT ? FIRST_MS : EVERY_MS);
    this.ping((ms) => {
      if (!(ms >= 0)) return;
      this.last.push(ms);
      if (this.last.length > KEPT) this.last.shift();
    });
  }

  /** Another room may be another line. */
  reset(): void {
    this.last.length = 0;
    this.nextAtMs = 0;
  }
}
