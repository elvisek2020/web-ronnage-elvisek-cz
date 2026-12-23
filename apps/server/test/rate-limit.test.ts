import { CLIENT_MESSAGE_RATE_LIMITS, INVENTORY_MUTATION_RATE_LIMIT } from '@ronnage/protocol';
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

  it('shares one budget between all bag and equipment changes (on top of their own limits)', () => {
    const { clock, limiter } = limiterAt();
    const { burst, perSecond } = INVENTORY_MUTATION_RATE_LIMIT;
    // Alternating types stay within each per-type bucket but drain the shared one.
    const types = ['item_move', 'item_equip', 'item_unequip'] as const;
    const first = Array.from({ length: burst }, (_, i) => limiter.take(types[i % types.length]));
    expect(first).toEqual(Array(burst).fill('allow'));
    expect(limiter.take('item_destroy')).toBe('reject_notify');
    expect(limiter.take('item_use')).toBe('reject');
    // Messages outside the group are unaffected.
    expect(limiter.take('loot_pickup')).toBe('allow');
    expect(limiter.take('move_to')).toBe('allow');
    // Refills at perSecond; a rejected message consumed nothing of its own bucket.
    clock.ms += 1000 / perSecond;
    expect(limiter.take('item_destroy')).toBe('allow');
    expect(limiter.take('item_destroy')).toBe('reject');
    // Sustained: about perSecond changes per second, whatever the mix.
    clock.ms += 10_000;
    const allowed = Array.from({ length: 100 }, (_, i) => {
      clock.ms += 50;
      return limiter.take(types[i % types.length]);
    }).filter((d) => d === 'allow').length;
    expect(allowed).toBeLessThanOrEqual(burst + perSecond * 5 + 1);
  });

  it('trades draw from the same budget as the bag (M6)', () => {
    const { limiter } = limiterAt();
    const types = ['shop_buy', 'shop_sell', 'shop_buyback'] as const;
    const { burst } = INVENTORY_MUTATION_RATE_LIMIT;
    const first = Array.from({ length: burst }, (_, i) => limiter.take(types[i % types.length]));
    expect(first).toEqual(Array(burst).fill('allow'));
    expect(limiter.take('shop_buy')).toBe('reject_notify');
    expect(limiter.take('item_equip')).toBe('reject');
    // Talking is no inventory change.
    expect(limiter.take('npc_interact')).toBe('allow');
    expect(limiter.take('npc_close')).toBe('allow');
  });

  it('sets the room backstop above what a client within the limits can send', () => {
    const perSecond =
      Object.values(CLIENT_MESSAGE_RATE_LIMITS).reduce((a, b) => a + b, 0) +
      UNKNOWN_MESSAGE_RATE_LIMIT;
    expect(MAX_MESSAGES_PER_SECOND).toBe(2 * perSecond);
  });
});
