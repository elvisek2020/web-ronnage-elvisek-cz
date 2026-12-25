/**
 * M4.16 (docs/milestones/M4.16.md §5): changes of the action bar on their way to the server. A swap is
 * two `hotbar_set`, the server takes four a second and drops the rest, so what is over the budget waits
 * here instead of being lost. The bar on screen = the last confirmed one + every change without an
 * answer, so the first answer of a swap never shows half of it. Pure: the time is passed in.
 */
import { CLIENT_MESSAGE_RATE_LIMITS, type HotbarEntry } from '@ronnage/protocol';
import { applyHotbarSets } from '../ui/hotbar-drag';

export type Bar = (HotbarEntry | null)[];
export interface HotbarSet {
  slot: number;
  entry: HotbarEntry | null;
}

const BURST = CLIENT_MESSAGE_RATE_LIMITS.hotbar_set;
/** Slower than the server refills: messages may arrive closer together than they were sent. */
const REFILL_PER_S = BURST * 0.75;
/** Without an answer for this long (ms) a change is given up (dropped by the server, a lost room). */
export const HOTBAR_ANSWER_MS = 4000;

export class HotbarOutbox {
  private confirmed: Bar;
  private pending: { set: HotbarSet; sentAtMs: number | null }[] = [];
  private tokens: number = BURST;
  private filledAtMs = 0;
  private view: Bar;

  constructor(bar: Bar) {
    this.confirmed = [...bar];
    this.view = [...bar];
  }

  /** The bar to show. */
  get shown(): Bar {
    return this.view;
  }

  /** A better guess of the bar the server has not told yet; own changes stay on top of it. */
  assume(bar: Bar): void {
    this.confirmed = [...bar];
    this.show();
  }

  /** The bar of a new room: nothing is on the way any more. */
  reset(bar: Bar): void {
    this.confirmed = [...bar];
    this.pending = [];
    this.show();
  }

  push(sets: readonly HotbarSet[]): void {
    for (const set of sets) this.pending.push({ set, sentAtMs: null });
    this.show();
  }

  /**
   * Sends what the budget allows. Returns when to call again (ms from now), null = nothing is waiting
   * for the budget or an answer. A refused `send` (no connection) drops every change.
   */
  flush(nowMs: number, send: (set: HotbarSet) => boolean): number | null {
    this.tokens = Math.min(
      BURST,
      this.tokens + (Math.max(nowMs - this.filledAtMs, 0) * REFILL_PER_S) / 1000,
    );
    this.filledAtMs = nowMs;
    const kept = this.pending.filter(
      ({ sentAtMs }) => sentAtMs === null || nowMs - sentAtMs < HOTBAR_ANSWER_MS,
    );
    if (kept.length < this.pending.length) {
      this.pending = kept;
      this.show();
    }
    for (const change of this.pending) {
      if (change.sentAtMs !== null) continue;
      if (this.tokens < 1) break;
      if (!send(change.set)) {
        this.pending = [];
        this.show();
        return null;
      }
      this.tokens -= 1;
      change.sentAtMs = nowMs;
    }
    const [oldest] = this.pending;
    if (!oldest) return null;
    const answer = oldest.sentAtMs === null ? Infinity : oldest.sentAtMs + HOTBAR_ANSWER_MS - nowMs;
    const waiting = this.pending.some(({ sentAtMs }) => sentAtMs === null);
    const budget = waiting ? ((1 - this.tokens) * 1000) / REFILL_PER_S : Infinity;
    return Math.max(1, Math.ceil(Math.min(answer, budget)));
  }

  /** `hotbar`: the answer to the oldest change on the way (they are answered in order), or news. */
  confirm(bar: Bar): void {
    this.confirmed = [...bar];
    this.dropSent(() => true);
  }

  /** `hotbar_rejected`: that change is gone, the others stay. */
  reject(slot: number): void {
    this.dropSent((set) => set.slot === slot);
  }

  private dropSent(which: (set: HotbarSet) => boolean): void {
    const at = this.pending.findIndex(({ set, sentAtMs }) => sentAtMs !== null && which(set));
    if (at >= 0) this.pending.splice(at, 1);
    this.show();
  }

  private show(): void {
    this.view = applyHotbarSets(
      this.confirmed,
      this.pending.map(({ set }) => set),
    );
  }
}
