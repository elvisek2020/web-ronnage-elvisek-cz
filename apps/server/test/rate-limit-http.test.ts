import { describe, expect, it } from 'vitest';
import {
  createRateLimiter,
  DEFAULT_HTTP_RATE_LIMITS,
  scaleRateLimits,
} from '../src/http/rate-limit';
import { manualClock } from './support-http';

describe('HTTP fixed-window rate limiter', () => {
  it('allows max hits per window, then rejects with retryAfterS until the window ends', () => {
    const clock = manualClock();
    const limiter = createRateLimiter({ max: 3, windowS: 60 }, clock.now);
    expect([limiter.hit('a'), limiter.hit('a'), limiter.hit('a')]).toEqual([
      { ok: true },
      { ok: true },
      { ok: true },
    ]);
    expect(limiter.hit('a')).toEqual({ ok: false, retryAfterS: 60 });
    clock.advance(59_500);
    expect(limiter.hit('a')).toEqual({ ok: false, retryAfterS: 1 });
    clock.advance(500);
    expect(limiter.hit('a')).toEqual({ ok: true });
  });

  it('keeps keys independent', () => {
    const clock = manualClock();
    const limiter = createRateLimiter({ max: 1, windowS: 10 }, clock.now);
    expect(limiter.hit('a').ok).toBe(true);
    expect(limiter.hit('a').ok).toBe(false);
    expect(limiter.hit('b').ok).toBe(true);
  });

  it('peek does not count; reset forgets the key', () => {
    const clock = manualClock();
    const limiter = createRateLimiter({ max: 2, windowS: 900 }, clock.now);
    expect(limiter.peek('mail')).toEqual({ ok: true });
    limiter.hit('mail');
    limiter.hit('mail');
    expect(limiter.peek('mail')).toEqual({ ok: false, retryAfterS: 900 });
    limiter.reset('mail');
    expect(limiter.peek('mail')).toEqual({ ok: true });
  });

  it('does not extend the window with rejected hits', () => {
    const clock = manualClock();
    const limiter = createRateLimiter({ max: 1, windowS: 10 }, clock.now);
    limiter.hit('a');
    for (let i = 0; i < 9; i++) {
      clock.advance(1000);
      expect(limiter.hit('a').ok).toBe(false);
    }
    clock.advance(1000);
    expect(limiter.hit('a').ok).toBe(true);
  });

  it('sweeps expired windows lazily', () => {
    const clock = manualClock();
    const limiter = createRateLimiter({ max: 5, windowS: 1 }, clock.now);
    for (let i = 0; i < 500; i++) limiter.hit(`ip-${i}`);
    expect(limiter.size()).toBe(500);
    clock.advance(2000);
    for (let i = 0; i < 500; i++) limiter.hit('same');
    expect(limiter.size()).toBe(1);
  });

  it('release takes back one counted hit', () => {
    const clock = manualClock();
    const limiter = createRateLimiter({ max: 2, windowS: 60 }, clock.now);
    limiter.hit('mail');
    limiter.hit('mail');
    expect(limiter.peek('mail').ok).toBe(false);
    limiter.release('mail');
    expect(limiter.peek('mail').ok).toBe(true);
    limiter.release('mail');
    expect(limiter.size()).toBe(0);
    limiter.release('unknown');
    expect(limiter.size()).toBe(0);
  });

  it('caps the number of tracked keys, evicting the oldest windows', () => {
    const clock = manualClock();
    const limiter = createRateLimiter({ max: 1, windowS: 900 }, clock.now, 3);
    for (const key of ['a', 'b', 'c']) limiter.hit(key);
    expect(limiter.hit('a').ok).toBe(false);
    limiter.hit('d');
    expect(limiter.size()).toBe(3);
    // `a` (oldest) was evicted; `b`..`d` still count.
    expect(limiter.peek('a').ok).toBe(true);
    expect(limiter.peek('d').ok).toBe(false);
  });

  it('has the documented defaults (M1.md §3.9)', () => {
    expect(DEFAULT_HTTP_RATE_LIMITS).toEqual({
      registerPerIp: { max: 10, windowS: 600 },
      loginPerIp: { max: 20, windowS: 60 },
      loginFailuresPerEmailAndIp: { max: 5, windowS: 900 },
      loginFailuresPerEmail: { max: 100, windowS: 900 },
      refreshPerIp: { max: 60, windowS: 60 },
      createCharacterPerAccount: { max: 10, windowS: 60 },
      verifyEmailPerIp: { max: 30, windowS: 600 },
      passwordResetRequestPerIp: { max: 10, windowS: 600 },
      passwordResetConfirmPerIp: { max: 20, windowS: 600 },
      bugReportPerAccount: { max: 5, windowS: 3600 },
      deleteCharacterPerAccount: { max: 10, windowS: 600 },
      settingsReadPerAccount: { max: 30, windowS: 60 },
      settingsWritePerAccount: { max: 30, windowS: 60 },
      // M4.19 (docs/milestones/M4.19.md §7).
      hallOfFamePerAccount: { max: 20, windowS: 60 },
      // G1 (docs/milestones/G1.md).
      guestPerIp: { max: 10, windowS: 86_400 },
    });
  });
});

describe('scaleRateLimits (HTTP_RATE_LIMIT_SCALE)', () => {
  it('multiplies every max and keeps the windows', () => {
    const scaled = scaleRateLimits(DEFAULT_HTTP_RATE_LIMITS, 20);
    expect(Object.keys(scaled).sort()).toEqual(Object.keys(DEFAULT_HTTP_RATE_LIMITS).sort());
    for (const key of Object.keys(DEFAULT_HTTP_RATE_LIMITS) as (keyof typeof scaled)[]) {
      const rule = DEFAULT_HTTP_RATE_LIMITS[key];
      expect(scaled[key]).toEqual({ max: rule.max * 20, windowS: rule.windowS });
    }
    expect(Object.isFrozen(scaled)).toBe(true);
  });

  it('returns equal limits for scale 1 without touching the input', () => {
    const before = structuredClone(DEFAULT_HTTP_RATE_LIMITS);
    expect(scaleRateLimits(DEFAULT_HTTP_RATE_LIMITS, 1)).toEqual(DEFAULT_HTTP_RATE_LIMITS);
    expect(DEFAULT_HTTP_RATE_LIMITS).toEqual(before);
  });

  it('rejects scales below 1 or fractions', () => {
    expect(() => scaleRateLimits(DEFAULT_HTTP_RATE_LIMITS, 0)).toThrow(RangeError);
    expect(() => scaleRateLimits(DEFAULT_HTTP_RATE_LIMITS, 1.5)).toThrow(RangeError);
  });

  it('lets a scaled limiter admit scale times more hits', () => {
    const clock = manualClock();
    const rule = scaleRateLimits(DEFAULT_HTTP_RATE_LIMITS, 3).registerPerIp;
    const limiter = createRateLimiter(rule, clock.now);
    const allowed = Array.from({ length: 40 }, () => limiter.hit('ip').ok).filter(Boolean);
    expect(allowed).toHaveLength(DEFAULT_HTTP_RATE_LIMITS.registerPerIp.max * 3);
  });
});
