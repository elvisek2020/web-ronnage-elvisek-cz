import { CLIENT_MESSAGE_RATE_LIMITS } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import {
  MAX_MESSAGES_PER_SECOND,
  MessageRateLimiter,
  UNKNOWN_MESSAGE_RATE_LIMIT,
} from '../src/rooms/rate-limit';

function limiterAt(start = 0) {
  const clock = { ms: start };
  return { clock, limiter: new MessageRateLimiter(() => clock.ms) };
}

const takeN = (limiter: MessageRateLimiter, type: unknown, n: number) =>
  Array.from({ length: n }, () => limiter.take(type));

describe('MessageRateLimiter', () => {
  it('allows a burst up to the per-type limit, then rejects and notifies once', () => {
    const { limiter } = limiterAt();
    const limit = CLIENT_MESSAGE_RATE_LIMITS.chat;
    expect(takeN(limiter, 'chat', limit)).toEqual(Array(limit).fill('allow'));
    expect(takeN(limiter, 'chat', 3)).toEqual(['reject_notify', 'reject', 'reject']);
  });

  it('refills over time and notifies again after a second', () => {
    const { clock, limiter } = limiterAt();
    takeN(limiter, 'chat', CLIENT_MESSAGE_RATE_LIMITS.chat + 1);
    clock.ms += 1000 / CLIENT_MESSAGE_RATE_LIMITS.chat;
    expect(limiter.take('chat')).toBe('allow');
    expect(limiter.take('chat')).toBe('reject');
    clock.ms += 1000;
    takeN(limiter, 'chat', CLIENT_MESSAGE_RATE_LIMITS.chat);
    expect(limiter.take('chat')).toBe('reject_notify');
  });

  it('keeps one bucket per type', () => {
    const { limiter } = limiterAt();
    takeN(limiter, 'chat', CLIENT_MESSAGE_RATE_LIMITS.chat + 1);
    expect(limiter.take('move_to')).toBe('allow');
  });

  it('shares one bucket between all unknown types', () => {
    const { limiter } = limiterAt();
    takeN(limiter, 'foo', UNKNOWN_MESSAGE_RATE_LIMIT);
    expect(limiter.take('bar')).toBe('reject_notify');
    expect(limiter.take(42)).toBe('reject');
  });

  it('sets the room backstop above what a client within the limits can send', () => {
    const perSecond =
      Object.values(CLIENT_MESSAGE_RATE_LIMITS).reduce((a, b) => a + b, 0) +
      UNKNOWN_MESSAGE_RATE_LIMIT;
    expect(MAX_MESSAGES_PER_SECOND).toBe(2 * perSecond);
  });
});
