import {
  CLIENT_MESSAGE_RATE_LIMITS,
  INVENTORY_MUTATION_RATE_LIMIT,
  isClientMessageType,
} from '@ronnage/protocol';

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

/** A bucket shared by several message types (on top of their own buckets). */
interface RateGroup {
  readonly key: string;
  readonly perSecond: number;
  readonly burst: number;
}

const INVENTORY_GROUP: RateGroup = {
  key: '*inventory_mutation',
  perSecond: INVENTORY_MUTATION_RATE_LIMIT.perSecond,
  burst: INVENTORY_MUTATION_RATE_LIMIT.burst,
};
const GROUP_OF: ReadonlyMap<string, RateGroup> = new Map(
  INVENTORY_MUTATION_RATE_LIMIT.types.map((type) => [type, INVENTORY_GROUP]),
);

/**
 * Per-client token buckets, one per C->S message type (PRD §9 limits from @ronnage/protocol).
 * Capacity = the per-second limit, refilled continuously. Types of a group (the M5 bag and
 * equipment changes, `INVENTORY_MUTATION_RATE_LIMIT`) also need a token of the group's shared
 * bucket; a message is admitted only when both buckets have one.
 */
export class MessageRateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(private readonly now: () => number = () => performance.now()) {}

  take(type: unknown): RateDecision {
    const known = isClientMessageType(type);
    const key = known ? type : UNKNOWN_KEY;
    const limit = known ? CLIENT_MESSAGE_RATE_LIMITS[type] : UNKNOWN_MESSAGE_RATE_LIMIT;
    const now = this.now();

    const bucket = this.refill(key, limit, limit, now);
    const group = known ? GROUP_OF.get(type) : undefined;
    const shared = group ? this.refill(group.key, group.perSecond, group.burst, now) : undefined;
    const empty = bucket.tokens < 1 ? bucket : shared && shared.tokens < 1 ? shared : undefined;
    if (!empty) {
      bucket.tokens -= 1;
      if (shared) shared.tokens -= 1;
      return 'allow';
    }
    if (now - empty.notifiedMs >= NOTIFY_INTERVAL_MS) {
      empty.notifiedMs = now;
      return 'reject_notify';
    }
    return 'reject';
  }

  /** The bucket of `key`, refilled at `perSecond` up to `capacity` (created full). */
  private refill(key: string, perSecond: number, capacity: number, now: number): Bucket {
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { tokens: capacity, updatedMs: now, notifiedMs: -Infinity };
      this.buckets.set(key, bucket);
    }
    bucket.tokens = Math.min(
      capacity,
      bucket.tokens + ((now - bucket.updatedMs) * perSecond) / 1000,
    );
    bucket.updatedMs = now;
    return bucket;
  }
}
