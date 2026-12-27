/**
 * E-mail verification logic (M4.1, ADR 0011, docs/milestones/M4.1.md §5): issuing one-time tokens,
 * handing the e-mail to the mailer, consuming tokens, and the gate the character routes and the
 * zone join ask. HTTP concerns (rate limits, status codes) live in http/auth-routes.ts.
 */
import { createHash, randomBytes } from 'node:crypto';
import {
  type AccountView,
  emailVerificationLink,
  isEmailVerificationTokenFormat,
  type VerifyEmailStatus,
} from '@ronnage/protocol';
import type { GuestLink } from '../guests/types';
import type { Logger } from '../logger';
import type { Mailer, VerificationEmailComposer } from '../mail';
import type { ServerMetrics } from '../metrics';
import type {
  AccountRepository,
  EmailVerificationGate,
  EmailVerificationRepository,
} from './types';

/** 32 random bytes → 43 base64url characters (`EMAIL_VERIFICATION_TOKEN_LENGTH`). */
export const EMAIL_VERIFICATION_TOKEN_BYTES = 32;

export function generateVerificationToken(): string {
  return randomBytes(EMAIL_VERIFICATION_TOKEN_BYTES).toString('base64url');
}

/** SHA-256 hex of the token: the only form that is stored. */
export function hashVerificationToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export interface EmailVerificationServiceDeps {
  readonly tokens: EmailVerificationRepository;
  readonly mailer: Mailer;
  readonly compose: VerificationEmailComposer;
  /** EMAIL_VERIFICATION_REQUIRED. When false, `sendVerification` sends nothing (`not_required`). */
  readonly required: boolean;
  /** EMAIL_VERIFICATION_TTL_S. */
  readonly tokenTtlS: number;
  /** PUBLIC_BASE_URL (no trailing slash). */
  readonly publicBaseUrl: string;
  /** Wall clock in epoch ms. */
  readonly now: () => number;
  readonly logger: Logger;
  readonly metrics: ServerMetrics;
}

/**
 * `sent`: token issued and the e-mail handed to the mailer (delivery runs in the background);
 * `already_verified` / `not_required`: nothing sent; `guest` (G1, ADR 0098): nothing sent either, his address is a placeholder.
 */
export type SendVerificationOutcome = 'sent' | 'already_verified' | 'not_required' | 'guest';

export type VerifyEmailOutcome =
  /** `turned` (G1): the link of a guest, whose account is one of a player from now on. */
  | { ok: true; status: VerifyEmailStatus; accountId: string; turned?: true }
  /** `email_taken` (G1): the link of a guest whose address somebody else confirmed meanwhile. */
  | {
      ok: false;
      error: 'verification_token_invalid' | 'verification_token_expired' | 'email_taken';
    };

export interface EmailVerificationService {
  /**
   * For an unverified account (`account.emailVerified === false`) and `required`: new token (`tokens.issue`, older links stop
   * working), link `emailVerificationLink(publicBaseUrl, token)`, `compose`, then `mailer.send`
   * WITHOUT awaiting delivery: a rejection is logged (`logger.error({ err, accountId })`, never the
   * token or the address) and counted (`mailsSent{kind, result: 'error'}`); success counts
   * `ok` (smtp) / `logged` / `skipped`. Resolves once the token is stored and the send started.
   */
  sendVerification(account: AccountView): Promise<SendVerificationOutcome>;
  /**
   * G1 (ADR 0098): the link a guest asked for. `store` keeps it together with its claim and answers the address to mail, or null = nothing
   * was stored; then nothing is sent and the answer is false. The mail names his `character`.
   */
  sendGuestLink(
    accountId: string,
    character: string,
    store: (link: GuestLink, now: Date) => Promise<string | null>,
  ): Promise<boolean>;
  /**
   * Malformed token (`isEmailVerificationTokenFormat`) or `not_found` → `verification_token_invalid`;
   * `expired` → `verification_token_expired`; `used` → `{ ok: true, status: 'already_verified' }`;
   * consumed → `{ ok: true, status: 'verified' }` (log info `{ accountId }`); `email_taken` stays.
   */
  verify(token: string): Promise<VerifyEmailOutcome>;
  /** Resolves when every delivery started so far has settled (tests; graceful shutdown). */
  idle(): Promise<void>;
}

export function createEmailVerificationService(
  deps: EmailVerificationServiceDeps,
): EmailVerificationService {
  const { tokens, mailer, compose, metrics, now } = deps;
  const logger = deps.logger.child({ component: 'email-verification' });
  const ttlMs = deps.tokenTtlS * 1000;
  /** Deliveries started and not yet settled (each removes itself when done). */
  const inFlight = new Set<Promise<void>>();

  function deliver(accountId: string, token: string, to: string, character?: string): void {
    const message = compose({
      to,
      link: emailVerificationLink(deps.publicBaseUrl, token),
      ttlS: deps.tokenTtlS,
      ...(character === undefined ? {} : { character }),
    });
    const { kind } = message;
    // The rejection handler is attached right away, so a failed delivery is never unhandled.
    let started: Promise<void>;
    try {
      started = mailer.send(message).then(
        (delivery) => {
          metrics.mailsSent.inc({ kind, result: delivery === 'smtp' ? 'ok' : delivery });
          logger.info({ accountId, kind }, 'verification e-mail sent');
        },
        (err: unknown) => {
          metrics.mailsSent.inc({ kind, result: 'error' });
          // Never the token, the link or the address: the mailer's errors are sanitized.
          logger.error({ err, accountId, kind }, 'verification e-mail failed');
        },
      );
    } catch (err) {
      // A synchronously throwing transport counts like a rejected delivery.
      metrics.mailsSent.inc({ kind, result: 'error' });
      logger.error({ err, accountId, kind }, 'verification e-mail failed');
      return;
    }
    const tracked: Promise<void> = started.finally(() => inFlight.delete(tracked));
    inFlight.add(tracked);
  }

  /** A new token and what is stored of it. */
  function newLink(accountId: string) {
    const token = generateVerificationToken();
    const nowMs = now();
    const tokenHash = hashVerificationToken(token);
    const link: GuestLink = { accountId, tokenHash, expiresAt: new Date(nowMs + ttlMs) };
    return { token, link, at: new Date(nowMs) };
  }

  return {
    async sendVerification(account) {
      if (account.guest) return 'guest';
      if (!deps.required) return 'not_required';
      if (account.emailVerified) return 'already_verified';
      const { token, link, at } = newLink(account.id);
      await tokens.issue(link, at);
      deliver(account.id, token, account.email);
      return 'sent';
    },

    async sendGuestLink(accountId, character, store) {
      const { token, link, at } = newLink(accountId);
      const to = await store(link, at);
      if (to === null) return false;
      deliver(accountId, token, to, character);
      return true;
    },

    async verify(token) {
      if (!isEmailVerificationTokenFormat(token)) {
        return { ok: false, error: 'verification_token_invalid' };
      }
      const result = await tokens.consume(hashVerificationToken(token), new Date(now()));
      if (result.ok) {
        const { accountId, turned } = result;
        logger.info({ accountId, ...(turned ? { turned } : {}) }, 'e-mail verified');
        return { ok: true, status: 'verified', accountId, ...(turned ? { turned } : {}) };
      }
      switch (result.reason) {
        case 'not_found':
          return { ok: false, error: 'verification_token_invalid' };
        case 'expired':
          return { ok: false, error: 'verification_token_expired' };
        case 'email_taken':
          return { ok: false, error: 'email_taken' };
        case 'used':
          // Both repositories report the account of a used row; without it nothing is known.
          return result.accountId === undefined
            ? { ok: false, error: 'verification_token_invalid' }
            : { ok: true, status: 'already_verified', accountId: result.accountId };
      }
    },

    async idle() {
      while (inFlight.size > 0) await Promise.allSettled([...inFlight]);
    },
  };
}

/**
 * `required = false`: always `verified`, no DB access (pre-M4.1 behaviour). Otherwise
 * `accounts.findById`: missing → `unknown_account`, `emailVerifiedAt === null` → `unverified`; a guest (G1, ADR 0098) has nothing to confirm
 * and is `verified`.
 * Repository errors propagate (callers answer 500 / 4500).
 */
export function createEmailVerificationGate(
  accounts: Pick<AccountRepository, 'findById'>,
  required: boolean,
): EmailVerificationGate {
  if (!required) return { status: () => Promise.resolve('verified') };
  return {
    async status(accountId) {
      const account = await accounts.findById(accountId);
      if (!account) return 'unknown_account';
      return account.emailVerifiedAt === null && account.kind !== 'guest'
        ? 'unverified'
        : 'verified';
    },
  };
}
