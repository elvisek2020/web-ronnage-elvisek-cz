/**
 * Client mirror of `INVENTORY_MUTATION_RATE_LIMIT` (token bucket): every change of the bag and the
 * equipment and, since M6, every trade draws from the same budget of the character. A request sent
 * beyond it would be dropped by the server without an answer. Pure, the caller passes the time.
 */
import { INVENTORY_MUTATION_RATE_LIMIT } from '@ronnage/protocol';

/** A small margin below the server's bucket (timers on both sides differ slightly). */
const NEEDED_TOKENS = 1.05;

export class MutationBudget {
  private tokens: number = INVENTORY_MUTATION_RATE_LIMIT.burst;
  private atMs: number | null = null;

  /** How long until the next request may go out (0 = now). */
  waitMs(nowMs: number): number {
    this.refill(nowMs);
    const missing = NEEDED_TOKENS - this.tokens;
    return missing <= 0 ? 0 : Math.ceil((missing * 1000) / INVENTORY_MUTATION_RATE_LIMIT.perSecond);
  }

  /** A request went out. */
  spend(nowMs: number): void {
    this.refill(nowMs);
    this.tokens -= 1;
  }

  private refill(nowMs: number): void {
    const { perSecond, burst } = INVENTORY_MUTATION_RATE_LIMIT;
    if (this.atMs !== null) {
      this.tokens = Math.min(burst, this.tokens + ((nowMs - this.atMs) * perSecond) / 1000);
    }
    this.atMs = nowMs;
  }
}
