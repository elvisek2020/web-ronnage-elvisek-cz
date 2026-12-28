/**
 * HN: one tap on a rope, and the character runs to it and pulls (`quest-use-intent.ts` does the same for things with more room round them: a rope is taken from one metre).
 * The server knows nothing of the walk, so any other own intent forgets it. Pure: distances and time are passed in.
 */

/** Client gap between two `quest_use` (server limit 2/s). */
const INTERVAL_MS = 600;
/** The drawn figure is ahead of the server while it runs (m): it has to be this much nearer than the reach. */
const AHEAD_M = 0.45;
/** It stands there: no part of the way is left (ms, m). */
const STANDS_MS = 180;
const STANDS_M = 0.02;

export class RopeVisit {
  private target: number | null = null;
  private sentMs = Number.NEGATIVE_INFINITY;
  private last: { readonly metres: number; readonly sinceMs: number } | null = null;

  constructor(readonly reachM: number) {}

  /** The rope he runs to. */
  get walkingTo(): number | null {
    return this.target;
  }

  /** A click or the key on a rope so far away. */
  plan(metres: number, nowMs: number): 'use' | 'walk' | 'wait' {
    if (metres > this.reachM) return 'walk';
    return nowMs - this.sentMs < INTERVAL_MS ? 'wait' : 'use';
  }

  /** The `move_to` to it went out. */
  walk(index: number): void {
    this.target = index;
    this.last = null;
  }

  /** `quest_use` went out. */
  sent(nowMs: number): void {
    this.sentMs = nowMs;
    this.target = null;
  }

  cancel(): void {
    this.target = null;
  }

  /** Every frame, `metres` = to the rope he runs to: true = he is there and can pull. */
  arrived(metres: number, nowMs: number): boolean {
    if (this.target === null) return false;
    if (!this.last || Math.abs(this.last.metres - metres) > STANDS_M)
      this.last = { metres, sinceMs: nowMs };
    if (nowMs - this.sentMs < INTERVAL_MS || metres > this.reachM) return false;
    return metres <= this.reachM - AHEAD_M || nowMs - this.last.sinceMs >= STANDS_MS;
  }
}
