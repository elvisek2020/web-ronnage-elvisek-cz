/**
 * V3, R3: one paid request to somebody a player talks with („překal přezku“, „nauč mě tlačítko“). It leaves as soon as the limits allow, nothing is asked twice
 * by itself, and whoever asks is told when no answer came. What counts as the answer is the caller's (`end`). No DOM.
 */
import type { MutationBudget } from '../inventory/mutation-budget';

/** A request without an answer gives the button back after this long (ms), as a trade. */
export const REQUEST_TIMEOUT_MS = 8_000;
/** Shortest gap between two (ms): these messages go once a second. */
export const REQUEST_GAP_MS = 1_050;
/** Another change of the bag is on its way: look again after this long (ms). */
const BUSY_GAP_MS = 350;

export interface OneRequestOptions<Request> {
  /** False = there is no connection. */
  readonly send: (request: Request) => boolean;
  readonly inventory: { readonly busy: boolean };
  /** Shared with every change of the bag, as the server counts. */
  readonly budget: MutationBudget;
  /** Not sent, or not answered in time. */
  readonly lost: (request: Request) => void;
  readonly now?: () => number;
}

export class OneRequest<Request> {
  private readonly now: () => number;
  private waiting: { readonly request: Request } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private sentAtMs = Number.NEGATIVE_INFINITY;

  constructor(private readonly options: OneRequestOptions<Request>) {
    this.now = options.now ?? (() => performance.now());
  }

  /** What is asked for, null = nothing. */
  get pending(): Request | null {
    return this.waiting?.request ?? null;
  }

  /** False while another one runs. */
  start(request: Request): boolean {
    if (this.waiting) return false;
    this.waiting = { request };
    this.dispatch();
    return true;
  }

  /** The answer is there, or nobody waits for one any more. */
  end(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.waiting = null;
  }

  private dispatch(): void {
    if (!this.waiting) return;
    const { budget, inventory, send } = this.options;
    const now = this.now();
    const wait = Math.max(
      budget.waitMs(now),
      this.sentAtMs + REQUEST_GAP_MS - now,
      inventory.busy ? BUSY_GAP_MS : 0,
    );
    if (wait > 0) {
      this.arm(wait, () => this.dispatch());
      return;
    }
    if (!send(this.waiting.request)) {
      this.giveUp();
      return;
    }
    budget.spend(now);
    this.sentAtMs = now;
    this.arm(REQUEST_TIMEOUT_MS, () => this.giveUp());
  }

  private giveUp(): void {
    const { waiting } = this;
    if (!waiting) return;
    this.end();
    this.options.lost(waiting.request);
  }

  private arm(ms: number, run: () => void): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      run();
    }, ms);
  }
}
