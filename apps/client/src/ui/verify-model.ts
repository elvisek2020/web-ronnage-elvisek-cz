/**
 * DOM-free logic of the "Potvrď e-mail" screen (M4.1): the resend cooldown, the validity line and
 * how a failed resend is shown. The server enforces the limits; the countdown only spares the
 * player a pointless click.
 */
import { HTTP_ERRORS } from '@ronnage/protocol';
import { isApiError } from '../api';
import { errorOf, type FormError } from './forms';

/** A running cooldown of the "Poslat znovu" button. */
export interface ResendCooldown {
  /** Wall-clock ms when the button is enabled again. */
  untilMs: number;
}

/**
 * Longest `retryAfterS` of a 429 that the button counts down. Longer waits (the daily limit) are
 * shown as `error.too_many_attempts` instead of a countdown of hours.
 */
export const MAX_COUNTDOWN_S = 300;

/** The countdown label is refreshed this often. */
export const COOLDOWN_TICK_MS = 1000;

const RESEND_KEY = 'ui.verify.resend';
const RESEND_COOLDOWN_KEY = 'ui.verify.resend_cooldown';
const TOO_MANY_ATTEMPTS_KEY = HTTP_ERRORS.rate_limited.i18nKey;

export function cooldownAfter(nowMs: number, seconds: number): ResendCooldown | null {
  return seconds > 0 ? { untilMs: nowMs + seconds * 1000 } : null;
}

/** Whole seconds left (rounded up, so the label never shows 0 while still disabled). */
export function remainingSeconds(state: ResendCooldown | null, nowMs: number): number {
  if (!state) return 0;
  return Math.max(0, Math.ceil((state.untilMs - nowMs) / 1000));
}

/** Label of the resend button: plain while enabled, a countdown while cooling down. */
export function resendLabel(remaining: number): FormError {
  return remaining > 0
    ? { i18nKey: RESEND_COOLDOWN_KEY, params: { seconds: remaining } }
    : { i18nKey: RESEND_KEY };
}

/** "Odkaz platí 24 hodin." for whole hours, otherwise minutes (rounded up). */
export function validityMessage(linkTtlS: number): {
  key: string;
  params: Record<string, number>;
} {
  if (linkTtlS > 0 && linkTtlS % 3600 === 0) {
    return { key: 'ui.verify.validity_hours', params: { hours: linkTtlS / 3600 } };
  }
  return { key: 'ui.verify.validity_minutes', params: { minutes: Math.ceil(linkTtlS / 60) } };
}

export interface ResendFailure {
  /** Countdown to start (a short 429), or null. */
  cooldown: ResendCooldown | null;
  /** Message for the notice line, or null when the countdown says it all. */
  notice: FormError | null;
}

/** How a failed `POST /api/auth/resend-verification` is shown. */
export function resendFailure(error: unknown, nowMs: number): ResendFailure {
  if (isApiError(error) && error.status === 429) {
    const retryAfterS = error.params?.retryAfterS;
    if (typeof retryAfterS === 'number' && retryAfterS > 0 && retryAfterS <= MAX_COUNTDOWN_S) {
      return { cooldown: cooldownAfter(nowMs, Math.ceil(retryAfterS)), notice: null };
    }
    // G1: a guest reads his own words with the time in them.
    const isOwn = error.i18nKey !== TOO_MANY_ATTEMPTS_KEY;
    return { cooldown: null, notice: isOwn ? errorOf(error) : { i18nKey: TOO_MANY_ATTEMPTS_KEY } };
  }
  return { cooldown: null, notice: errorOf(error) };
}

export interface CooldownTickerOptions {
  /** Wall clock in ms (fake timers in tests also fake `Date`). */
  now?: () => number;
  /** Called at once on `start` and then every second with the seconds left (0 = enabled). */
  onChange: (remaining: number) => void;
}

/** Drives the countdown label; `stop()` clears the timer (screen left). */
export class CooldownTicker {
  private readonly now: () => number;
  private state: ResendCooldown | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly options: CooldownTickerOptions) {
    this.now = options.now ?? (() => Date.now());
  }

  get remaining(): number {
    return remainingSeconds(this.state, this.now());
  }

  /** Starts (or replaces) the countdown; `null` ends it. */
  start(state: ResendCooldown | null): void {
    this.clearTimer();
    this.state = state;
    const remaining = this.remaining;
    this.options.onChange(remaining);
    if (remaining === 0) {
      this.state = null;
      return;
    }
    this.timer = setInterval(() => {
      const left = this.remaining;
      if (left === 0) {
        this.clearTimer();
        this.state = null;
      }
      this.options.onChange(left);
    }, COOLDOWN_TICK_MS);
  }

  stop(): void {
    this.clearTimer();
    this.state = null;
  }

  private clearTimer(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
