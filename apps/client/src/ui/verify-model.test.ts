import { httpErrorBody } from '@ronnage/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api';
import {
  COOLDOWN_TICK_MS,
  CooldownTicker,
  MAX_COUNTDOWN_S,
  cooldownAfter,
  remainingSeconds,
  resendFailure,
  resendLabel,
  validityMessage,
} from './verify-model';

const rateLimited = (retryAfterS?: number) =>
  new ApiError(
    429,
    'rate_limited',
    httpErrorBody('rate_limited').error.i18nKey,
    retryAfterS === undefined ? undefined : { retryAfterS },
  );

describe('cooldown', () => {
  it('counts whole seconds up to the end', () => {
    const state = cooldownAfter(10_000, 60);
    expect(state).toEqual({ untilMs: 70_000 });
    expect(remainingSeconds(state, 10_000)).toBe(60);
    expect(remainingSeconds(state, 10_001)).toBe(60);
    expect(remainingSeconds(state, 69_001)).toBe(1);
    expect(remainingSeconds(state, 70_000)).toBe(0);
    expect(remainingSeconds(state, 99_000)).toBe(0);
  });

  it('has no cooldown for zero seconds or no state', () => {
    expect(cooldownAfter(0, 0)).toBeNull();
    expect(remainingSeconds(null, 0)).toBe(0);
  });

  it('labels the button with a plural countdown while cooling down', () => {
    expect(resendLabel(0)).toEqual({ i18nKey: 'ui.verify.resend' });
    expect(resendLabel(3)).toEqual({
      i18nKey: 'ui.verify.resend_cooldown',
      params: { seconds: 3 },
    });
  });
});

describe('validityMessage', () => {
  it('uses hours for whole hours and minutes otherwise', () => {
    expect(validityMessage(86_400)).toEqual({
      key: 'ui.verify.validity_hours',
      params: { hours: 24 },
    });
    expect(validityMessage(3600)).toEqual({
      key: 'ui.verify.validity_hours',
      params: { hours: 1 },
    });
    expect(validityMessage(5400)).toEqual({
      key: 'ui.verify.validity_minutes',
      params: { minutes: 90 },
    });
    expect(validityMessage(61)).toEqual({
      key: 'ui.verify.validity_minutes',
      params: { minutes: 2 },
    });
  });
});

describe('resendFailure', () => {
  it('counts down a short 429', () => {
    expect(resendFailure(rateLimited(42), 1000)).toEqual({
      cooldown: { untilMs: 43_000 },
      notice: null,
    });
    expect(resendFailure(rateLimited(MAX_COUNTDOWN_S), 0).cooldown).toEqual({
      untilMs: MAX_COUNTDOWN_S * 1000,
    });
  });

  it('shows too_many_attempts for the daily limit or a 429 without retryAfterS', () => {
    const tooMany = { cooldown: null, notice: { i18nKey: 'error.too_many_attempts' } };
    expect(resendFailure(rateLimited(MAX_COUNTDOWN_S + 1), 0)).toEqual(tooMany);
    expect(resendFailure(rateLimited(), 0)).toEqual(tooMany);
  });

  it('G1: a guest reads his own words with the time in them', () => {
    const limit = new ApiError(429, 'rate_limited', 'ui.guest.mail_limit', { hours: 23 });
    expect(resendFailure(limit, 0)).toEqual({
      cooldown: null,
      notice: { i18nKey: 'ui.guest.mail_limit', params: { hours: 23 } },
    });
    const wait = { seconds: 42, retryAfterS: 42 };
    expect(
      resendFailure(new ApiError(429, 'rate_limited', 'ui.guest.mail_wait', wait), 1000),
    ).toEqual({ cooldown: { untilMs: 43_000 }, notice: null });
  });

  it('shows other errors as they are', () => {
    const offline = new ApiError(0, 'network', 'error.server_unavailable');
    expect(resendFailure(offline, 0)).toEqual({
      cooldown: null,
      notice: { i18nKey: 'error.server_unavailable' },
    });
    expect(resendFailure(new Error('boom'), 0).notice).toEqual({ i18nKey: 'error.server_error' });
  });
});

describe('CooldownTicker', () => {
  beforeEach(() => vi.useFakeTimers({ now: 1_000_000 }));
  afterEach(() => vi.useRealTimers());

  it('ticks once per second and stops at zero', () => {
    const seen: number[] = [];
    const ticker = new CooldownTicker({ onChange: (remaining) => seen.push(remaining) });
    ticker.start(cooldownAfter(Date.now(), 3));
    expect(seen).toEqual([3]);
    vi.advanceTimersByTime(COOLDOWN_TICK_MS * 5);
    expect(seen).toEqual([3, 2, 1, 0]);
    expect(ticker.remaining).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('reports zero at once without a cooldown', () => {
    const onChange = vi.fn();
    new CooldownTicker({ onChange }).start(null);
    expect(onChange).toHaveBeenCalledExactlyOnceWith(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('replaces a running countdown and clears its timer on stop', () => {
    const seen: number[] = [];
    const ticker = new CooldownTicker({ onChange: (remaining) => seen.push(remaining) });
    ticker.start(cooldownAfter(Date.now(), 60));
    vi.advanceTimersByTime(COOLDOWN_TICK_MS);
    ticker.start(cooldownAfter(Date.now(), 2));
    expect(vi.getTimerCount()).toBe(1);
    expect(seen).toEqual([60, 59, 2]);
    ticker.stop();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(COOLDOWN_TICK_MS * 10);
    expect(seen).toEqual([60, 59, 2]);
    expect(ticker.remaining).toBe(0);
  });

  it('uses an injected clock', () => {
    let now = 0;
    const seen: number[] = [];
    const ticker = new CooldownTicker({ now: () => now, onChange: (r) => seen.push(r) });
    ticker.start(cooldownAfter(now, 2));
    now = 1500;
    vi.advanceTimersByTime(COOLDOWN_TICK_MS);
    now = 2000;
    vi.advanceTimersByTime(COOLDOWN_TICK_MS);
    expect(seen).toEqual([2, 1, 0]);
  });
});
