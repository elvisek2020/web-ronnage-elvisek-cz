import { CLIENT_MESSAGE_RATE_LIMITS, isClientMessageType } from '@ronnage/protocol';

/** Messages per second for types the protocol does not know (they all share one bucket). */
export const UNKNOWN_MESSAGE_RATE_LIMIT = 2;

/**
 * Colyseus' room-wide backstop (`maxMessagesPerSecond`, disconnects). A token bucket admits a
 * full burst plus one second of refill within a second, so a client that respects every
 * per-type limit sends at most twice their sum; only floods beyond that are dropped.
 */
export const MAX_MESSAGES_PER_SECOND =
  2 *
  (Object.values(CLIENT_MESSAGE_RATE_LIMITS).reduce((sum, limit) => sum + limit, 0) +
    UNKNOWN_MESSAGE_RATE_LIMIT);

/** `notify`: reject and tell the client (`rate_limited`), at most once per second per type. */
export type RateDecision = 'allow' | 'reject' | 'reject_notify';

interface Bucket {
  tokens: number;
  updatedMs: number;
  notifiedMs: number;
}

const UNKNOWN_KEY = '*unknown';
const NOTIFY_INTERVAL_MS = 1000;

/**
 * Per-client token buckets, one per C->S message type (PRD §9 limits from @ronnage/protocol).
 * Capacity = the per-second limit, refilled continuously.
 */
export class MessageRateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(private readonly now: () => number = () => performance.now()) {}

  take(type: unknown): RateDecision {
    const known = isClientMessageType(type);
    const key = known ? type : UNKNOWN_KEY;
    const limit = known ? CLIENT_MESSAGE_RATE_LIMITS[type] : UNKNOWN_MESSAGE_RATE_LIMIT;
    const now = this.now();

    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { tokens: limit, updatedMs: now, notifiedMs: -Infinity };
      this.buckets.set(key, bucket);
    }
    bucket.tokens = Math.min(limit, bucket.tokens + ((now - bucket.updatedMs) * limit) / 1000);
    bucket.updatedMs = now;

    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      return 'allow';
    }
    if (now - bucket.notifiedMs >= NOTIFY_INTERVAL_MS) {
      bucket.notifiedMs = now;
      return 'reject_notify';
    }
    return 'reject';
  }
}
