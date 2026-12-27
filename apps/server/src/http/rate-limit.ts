/**
 * In-memory fixed-window rate limits for the HTTP API (docs/milestones/M1.md §3.9). Per process:
 * a multi-instance deployment needs a shared store (known gap, ADR 0005).
 */
import type { HttpRateLimits, RateLimitRule } from './types';

export const DEFAULT_HTTP_RATE_LIMITS: HttpRateLimits = Object.freeze({
  registerPerIp: { max: 10, windowS: 600 },
  loginPerIp: { max: 20, windowS: 60 },
  loginFailuresPerEmailAndIp: { max: 5, windowS: 900 },
  loginFailuresPerEmail: { max: 100, windowS: 900 },
  refreshPerIp: { max: 60, windowS: 60 },
  createCharacterPerAccount: { max: 10, windowS: 60 },
  verifyEmailPerIp: { max: 30, windowS: 600 },
  // P1 (docs/milestones/P1.md §3.5, §4.4).
  passwordResetRequestPerIp: { max: 10, windowS: 600 },
  passwordResetConfirmPerIp: { max: 20, windowS: 600 },
  bugReportPerAccount: { max: 5, windowS: 3600 },
  // M4.11 (docs/milestones/M4.11.md §7.1): DELETE /api/characters/:id, every request counts.
  deleteCharacterPerAccount: { max: 10, windowS: 600 },
  // M4.16 (docs/milestones/M4.16.md §9): GET and PUT /api/settings.
  settingsReadPerAccount: { max: 30, windowS: 60 },
  settingsWritePerAccount: { max: 30, windowS: 60 },
  // M4.19 (docs/milestones/M4.19.md §7): GET /api/hall-of-fame.
  hallOfFamePerAccount: { max: 20, windowS: 60 },
  // G1 (docs/milestones/G1.md): POST /api/guest.
  guestPerIp: { max: 10, windowS: 86_400 },
});

/**
 * Multiplies every rule's `max` by `scale` (windows unchanged). Used for `HTTP_RATE_LIMIT_SCALE`
 * (M2.md §6.6): the load-test bots register and log in from one address, which the production
 * limits would refuse. Never scale in production.
 */
export function scaleRateLimits(limits: HttpRateLimits, scale: number): HttpRateLimits {
  if (!Number.isInteger(scale) || scale < 1) {
    throw new RangeError(`rate limit scale must be an integer >= 1, got ${scale}`);
  }
  const scaled = {} as Record<keyof HttpRateLimits, RateLimitRule>;
  for (const key of Object.keys(limits) as (keyof HttpRateLimits)[]) {
    const rule = limits[key];
    scaled[key] = { max: rule.max * scale, windowS: rule.windowS };
  }
  return Object.freeze(scaled);
}

export type RateLimitResult = { ok: true } | { ok: false; retryAfterS: number };

export interface RateLimiter {
  /** Counts one hit for `key`; rejected hits are not counted. */
  hit(key: string): RateLimitResult;
  /** Whether a hit would currently be allowed, without counting it. */
  peek(key: string): RateLimitResult;
  /** Forgets the key (e.g. clears an e-mail's failed-login counter after a success). */
  reset(key: string): void;
  /** Forgets every key that begins with `prefix` (walks all keys: for rare events only). */
  resetAll(prefix: string): void;
  /** Takes back one counted hit (an attempt that ended without a verdict, e.g. a server error). */
  release(key: string): void;
  /** Keys currently tracked (expired windows may linger until the next sweep). */
  size(): number;
}

interface Window {
  startMs: number;
  count: number;
}

/** Expired windows are removed every this many hits (lazy sweep, no timers). */
const SWEEP_EVERY_HITS = 1000;

/**
 * Hard cap of tracked keys per limiter. Reaching it sweeps expired windows at once; if the map is
 * still full the oldest windows are evicted (Map iteration = insertion order = window start), so
 * memory stays bounded however many distinct keys (addresses, e-mails) an attacker sends.
 */
export const DEFAULT_MAX_KEYS = 100_000;

export function createRateLimiter(
  rule: RateLimitRule,
  now: () => number,
  maxKeys: number = DEFAULT_MAX_KEYS,
): RateLimiter {
  const windowMs = rule.windowS * 1000;
  const windows = new Map<string, Window>();
  let hitsSinceSweep = 0;

  const current = (key: string, nowMs: number): Window | undefined => {
    const window = windows.get(key);
    if (window && nowMs - window.startMs < windowMs) return window;
    if (window) windows.delete(key);
    return undefined;
  };

  const check = (window: Window | undefined, nowMs: number): RateLimitResult => {
    if (rule.max <= 0) return { ok: false, retryAfterS: rule.windowS };
    if (!window || window.count < rule.max) return { ok: true };
    return {
      ok: false,
      retryAfterS: Math.max(1, Math.ceil((window.startMs + windowMs - nowMs) / 1000)),
    };
  };

  const sweep = (nowMs: number) => {
    for (const [key, window] of windows) {
      if (nowMs - window.startMs >= windowMs) windows.delete(key);
    }
  };

  return {
    hit(key) {
      const nowMs = now();
      if (++hitsSinceSweep >= SWEEP_EVERY_HITS) {
        hitsSinceSweep = 0;
        sweep(nowMs);
      }
      const window = current(key, nowMs);
      const result = check(window, nowMs);
      if (!result.ok) return result;
      if (window) {
        window.count += 1;
        return result;
      }
      if (windows.size >= maxKeys) {
        sweep(nowMs);
        for (const oldest of windows.keys()) {
          if (windows.size < maxKeys) break;
          windows.delete(oldest);
        }
      }
      windows.set(key, { startMs: nowMs, count: 1 });
      return result;
    },
    peek(key) {
      const nowMs = now();
      return check(current(key, nowMs), nowMs);
    },
    reset(key) {
      windows.delete(key);
    },
    resetAll(prefix) {
      for (const key of windows.keys()) if (key.startsWith(prefix)) windows.delete(key);
    },
    release(key) {
      const window = current(key, now());
      if (!window) return;
      window.count -= 1;
      if (window.count <= 0) windows.delete(key);
    },
    size() {
      return windows.size;
    },
  };
}
