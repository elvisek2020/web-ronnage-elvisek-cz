/**
 * Password reset by e-mail (P1, ADR 0018, docs/milestones/P1.md §3.4): issuing one-time tokens,
 * handing the e-mail to the mailer and consuming tokens with a new password. HTTP concerns
 * (per-IP limits, 204/400/410 answers) live in http/password-reset-routes.ts.
 */
import { createHash, randomBytes } from 'node:crypto';
import {
  checkPassword,
  type HttpErrorParams,
  isEmailFormat,
  isPasswordResetTokenFormat,
  normalizeEmail,
  passwordResetLink,
} from '@ronnage/protocol';
import type { RateLimiter } from '../http/rate-limit';
import { type Logger, loggableError } from '../logger';
import type { Mailer, PasswordResetEmailComposer } from '../mail';
import type { ServerMetrics } from '../metrics';
import type { PasswordHasher } from './password';
import type { AccountRepository, PasswordResetRepository } from './types';

/** 32 random bytes → 43 base64url characters (`PASSWORD_RESET_TOKEN_LENGTH`). */
export const PASSWORD_RESET_TOKEN_BYTES = 32;

export function generatePasswordResetToken(): string {
  return randomBytes(PASSWORD_RESET_TOKEN_BYTES).toString('base64url');
}

/** SHA-256 hex of the token: the only form that is stored. */
export function hashPasswordResetToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export interface PasswordResetServiceDeps {
  readonly accounts: Pick<AccountRepository, 'findByEmail' | 'findById'>;
  readonly tokens: PasswordResetRepository;
  /** The zone ends every open connection of the account. Called right after the commit. */
  readonly passwordChanged: (accountId: string) => void;
  readonly passwords: PasswordHasher;
  readonly mailer: Mailer;
  readonly compose: PasswordResetEmailComposer;
  /** False when the mailer is `disabled`: `request` sends nothing (`disabled`). */
  readonly enabled: boolean;
  /** PASSWORD_RESET_TTL_S. */
  readonly tokenTtlS: number;
  /** PUBLIC_BASE_URL (no trailing slash). */
  readonly publicBaseUrl: string;
  /** `{ max: 1, windowS: PASSWORD_RESET_COOLDOWN_S }` keyed by account id – never scaled. */
  readonly cooldown: RateLimiter;
  /** `{ max: PASSWORD_RESET_MAX_PER_DAY, windowS: 86400 }` keyed by account id – never scaled. */
  readonly daily: RateLimiter;
  /** Wall clock in epoch ms. */
  readonly now: () => number;
  readonly logger: Logger;
  readonly metrics: ServerMetrics;
}

/**
 * Metric label of `passwordResetRequests{result}` and what tests assert. The HTTP answer is 204
 * for every one of them (no account enumeration).
 */
export type PasswordResetRequestOutcome =
  'sent' | 'invalid_email' | 'unknown_account' | 'banned' | 'cooldown' | 'daily_limit' | 'disabled';

export type ConfirmPasswordResetOutcome =
  | {
      ok: true;
      accountId: string;
      /** Normalised e-mail of the account (the route clears its failed-login counter). */
      email: string;
      verifiedNow: boolean;
      sessionsRevoked: number;
    }
  | {
      ok: false;
      error:
        'reset_token_invalid' | 'reset_token_expired' | 'password_too_short' | 'password_too_long';
      params?: HttpErrorParams;
    };

export interface PasswordResetService {
  /**
   * `email` is the raw body field. Order: `!enabled` → `disabled`; `normalizeEmail` +
   * `isEmailFormat` fails → `invalid_email`; `findByEmail` null → `unknown_account`; banned
   * (`bannedUntil > now`) → `banned`; per-account `cooldown` then `daily` limiter (a daily
   * rejection releases the cooldown hit) → `cooldown` / `daily_limit`; else new token
   * (`tokens.issue`, older links stop working), link `passwordResetLink(publicBaseUrl, token)`,
   * `compose`, `mailer.send` NOT awaited (rejection logged `{ err, accountId, kind }` and counted
   * `mailsSent{kind: 'reset_password', result: 'error'}`) → `sent`. Increments
   * `passwordResetRequests{result}` once. Repository errors (DB) release the limiter hits, count
   * `error` and reject (the route has already answered 204 and only logs).
   */
  request(email: string): Promise<PasswordResetRequestOutcome>;
  /**
   * Malformed token (`isPasswordResetTokenFormat`) → `reset_token_invalid` (no DB access);
   * `checkPassword(password)` fails → `password_too_short` / `password_too_long` with params (no
   * DB access); `tokens.peek`: `not_found` / `used` → invalid, `expired` → expired (no hashing);
   * `passwords.hash(password)`; `tokens.consume(hash(token), passwordHash, now)` (same mapping);
   * `passwordChanged(accountId)`; `accounts.findById` for the e-mail; info log `{ accountId, verifiedNow, sessionsRevoked }`
   * "password reset" (never the token or the address).
   */
  confirm(token: string, password: string): Promise<ConfirmPasswordResetOutcome>;
  /** Resolves when every delivery started so far has settled (tests; graceful shutdown). */
  idle(): Promise<void>;
}

const INVALID = { ok: false, error: 'reset_token_invalid' } as const;
const EXPIRED = { ok: false, error: 'reset_token_expired' } as const;

/** `peek` / `consume` failure → confirm answer (`used` reads as invalid: the link is spent). */
function tokenFailure(reason: 'not_found' | 'used' | 'expired'): ConfirmPasswordResetOutcome {
  return reason === 'expired' ? EXPIRED : INVALID;
}

export function createPasswordResetService(deps: PasswordResetServiceDeps): PasswordResetService {
  const { accounts, tokens, passwords, mailer, compose, metrics, now, cooldown, daily } = deps;
  const logger = deps.logger.child({ component: 'password-reset' });
  const ttlMs = deps.tokenTtlS * 1000;
  /** Deliveries started and not yet settled (each removes itself when done). */
  const inFlight = new Set<Promise<void>>();

  function deliver(accountId: string, token: string, to: string): void {
    const message = compose({
      to,
      link: passwordResetLink(deps.publicBaseUrl, token),
      ttlS: deps.tokenTtlS,
    });
    const { kind } = message;
    // The rejection handler is attached right away, so a failed delivery is never unhandled.
    let started: Promise<void>;
    try {
      started = mailer.send(message).then(
        (delivery) => {
          metrics.mailsSent.inc({ kind, result: delivery === 'smtp' ? 'ok' : delivery });
          logger.info({ accountId, kind }, 'password reset e-mail sent');
        },
        (err: unknown) => {
          metrics.mailsSent.inc({ kind, result: 'error' });
          // Never the token, the link or the address: the mailer's errors are sanitized.
          logger.error({ err, accountId, kind }, 'password reset e-mail failed');
        },
      );
    } catch (err) {
      // A synchronously throwing transport counts like a rejected delivery.
      metrics.mailsSent.inc({ kind, result: 'error' });
      logger.error({ err, accountId, kind }, 'password reset e-mail failed');
      return;
    }
    const tracked: Promise<void> = started.finally(() => inFlight.delete(tracked));
    inFlight.add(tracked);
  }

  async function resolveRequest(raw: string): Promise<PasswordResetRequestOutcome> {
    if (!deps.enabled) return 'disabled';
    const email = normalizeEmail(raw);
    if (!isEmailFormat(email)) return 'invalid_email';
    const account = await accounts.findByEmail(email);
    // M4.19 (ADR 0064), G1 (ADR 0098): a bot and a guest have no password and no mailbox.
    if (account?.kind !== 'player') return 'unknown_account';
    const nowMs = now();
    if (account.bannedUntil !== null && account.bannedUntil.getTime() > nowMs) return 'banned';

    const key = account.id;
    if (!cooldown.hit(key).ok) return 'cooldown';
    if (!daily.hit(key).ok) {
      cooldown.release(key);
      return 'daily_limit';
    }
    const token = generatePasswordResetToken();
    try {
      await tokens.issue(
        {
          accountId: key,
          tokenHash: hashPasswordResetToken(token),
          expiresAt: new Date(nowMs + ttlMs),
        },
        new Date(nowMs),
      );
    } catch (error) {
      // Nothing was sent: the attempt must not use up the account's sends.
      cooldown.release(key);
      daily.release(key);
      throw error;
    }
    deliver(key, token, account.email);
    return 'sent';
  }

  return {
    async request(email) {
      let outcome: PasswordResetRequestOutcome;
      try {
        outcome = await resolveRequest(email);
      } catch (error) {
        metrics.passwordResetRequests.inc({ result: 'error' });
        throw error;
      }
      metrics.passwordResetRequests.inc({ result: outcome });
      // Nothing identifying (no address, no account id for unknown addresses).
      logger.debug({ result: outcome }, 'password reset request');
      return outcome;
    },

    async confirm(token, password) {
      if (!isPasswordResetTokenFormat(token)) return INVALID;
      const policy = checkPassword(password);
      if (!policy.ok) return { ok: false, error: policy.error, params: policy.params };

      const tokenHash = hashPasswordResetToken(token);
      // Peek first: an unknown, used or expired token never costs an argon2 hash.
      const peeked = await tokens.peek(tokenHash, new Date(now()));
      if (!peeked.ok) return tokenFailure(peeked.reason);

      const passwordHash = await passwords.hash(password);
      // The hash took a while: consume re-checks under a row lock with a fresh clock.
      const consumed = await tokens.consume(tokenHash, passwordHash, new Date(now()));
      if (!consumed.ok) return tokenFailure(consumed.reason);

      const { accountId, verifiedNow, sessionsRevoked } = consumed;
      // First of all: nothing after this may fail and leave an intruder in the game.
      try {
        deps.passwordChanged(accountId);
      } catch (err) {
        logger.error({ err: loggableError(err), accountId }, 'password reset: game not ended');
      }
      const account = await accounts.findById(accountId);
      logger.info({ accountId, verifiedNow, sessionsRevoked }, 'password reset');
      return {
        ok: true,
        accountId,
        email: account?.email ?? '',
        verifiedNow,
        sessionsRevoked,
      };
    },

    async idle() {
      while (inFlight.size > 0) await Promise.allSettled([...inFlight]);
    },
  };
}
