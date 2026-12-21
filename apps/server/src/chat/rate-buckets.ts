import type { ChatRate } from '@ronnage/content-schema';

/** The buckets one message consumes from: always `rate`, a `zone` message also `zoneRate`. */
export interface BucketSet {
  readonly rate: ChatRate;
  readonly zoneRate?: ChatRate;
}

export type TakeResult = { ok: true } | { ok: false; retryInS: number };

interface Bucket {
  tokens: number;
  atMs: number;
  /** The rate last used with this bucket (pruning decides "full" with it). */
  rate: ChatRate;
}

interface AccountBuckets {
  main?: Bucket;
  zone?: Bucket;
}

/** A sweep for idle full buckets runs every this many `take` calls (no timers). */
const PRUNE_EVERY = 256;

/** Tokens of a bucket at `nowMs` under `rate` (continuous refill, capped at the burst). */
function tokensAt(bucket: Bucket | undefined, rate: ChatRate, nowMs: number): number {
  if (!bucket) return rate.burst;
  const elapsedS = Math.max(0, nowMs - bucket.atMs) / 1000;
  return Math.min(rate.burst, bucket.tokens + elapsedS * rate.per_s);
}

/** Whole seconds until a bucket with `tokens` holds one token again (at least 1). */
function retryIn(tokens: number, rate: ChatRate): number {
  return Math.max(1, Math.ceil((1 - tokens) / rate.per_s));
}

/**
 * Chat token buckets keyed by ACCOUNT id (docs/milestones/M4.7.md §6.1), so a relog or another
 * character of the account does not reset them. One message costs one token of every bucket it
 * uses; a `zone` message is taken from both buckets atomically (only when both have a token).
 * The rates may change between calls (a character stops being "new"): stored tokens are re-read
 * under the current rate, capped at its burst. Pure: the caller passes the time.
 */
export class ChatRateBuckets {
  private readonly accounts = new Map<string, AccountBuckets>();
  private takes = 0;

  take(accountId: string, buckets: BucketSet, nowMs: number): TakeResult {
    if (++this.takes % PRUNE_EVERY === 0) this.prune(nowMs);
    const state = this.accounts.get(accountId) ?? {};
    const main = tokensAt(state.main, buckets.rate, nowMs);
    const zone = buckets.zoneRate ? tokensAt(state.zone, buckets.zoneRate, nowMs) : Infinity;
    if (main < 1 || zone < 1) {
      let wait = main < 1 ? retryIn(main, buckets.rate) : 0;
      if (buckets.zoneRate && zone < 1) wait = Math.max(wait, retryIn(zone, buckets.zoneRate));
      return { ok: false, retryInS: wait };
    }
    state.main = { tokens: main - 1, atMs: nowMs, rate: buckets.rate };
    if (buckets.zoneRate) state.zone = { tokens: zone - 1, atMs: nowMs, rate: buckets.zoneRate };
    this.accounts.set(accountId, state);
    return { ok: true };
  }

  /** Accounts with stored buckets (tests: pruning). */
  get size(): number {
    return this.accounts.size;
  }

  /** Drops accounts whose buckets are all full again (they behave exactly like no entry). */
  prune(nowMs: number): void {
    for (const [accountId, state] of this.accounts) {
      const full = (bucket: Bucket | undefined) =>
        !bucket || tokensAt(bucket, bucket.rate, nowMs) >= bucket.rate.burst;
      if (full(state.main) && full(state.zone)) this.accounts.delete(accountId);
    }
  }
}
