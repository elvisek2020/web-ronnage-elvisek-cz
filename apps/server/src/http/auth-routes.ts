/**
 * `/api/auth/*` (docs/milestones/M1.md §3.2–3.5; M4.1 e-mail verification: register/login send the
 * link, `me`, `verify-email`, `resend-verification` – docs/milestones/M4.1.md §5.2, ADR 0011).
 */
import {
  API_PATH_PREFIX,
  API_ROUTES,
  checkCredentials,
  type AccountView,
  LoginRequestSchema,
  type MeResponse,
  RegisterRequestSchema,
  type RegisterResponse,
  type SessionResponse,
  VerifyEmailRequestSchema,
  type VerifyEmailResponse,
} from '@ronnage/protocol';
import type { Request, Response, Router } from 'express';
import type { EmailVerificationService } from '../auth/email-verification';
import { accountView, type AuthService, type IssuedSession } from '../auth/service';
import type { GuestService } from '../guests/service';
import type {
  AccessTokenVerifier,
  AccountRepository,
  EmailVerificationRepository,
} from '../auth/types';
import { type Logger, loggableError } from '../logger';
import type { ServerMetrics } from '../metrics';
import { authenticatedAccountId, requireBearer } from './bearer';
import { clientIp, clientLoginKey, clientRateLimitKey } from './client-ip';
import { clearRefreshCookie, hasCsrfHeader, readRefreshToken, setRefreshCookie } from './cookies';
import { sendError, sendRateLimited } from './errors';
import { guarded, jsonBody, rateLimit } from './middleware';
import type { LoginAttempts } from './login-attempts';
import type { RateLimiter } from './rate-limit';
import type { ApiSettings } from './types';

export interface AuthRouteDeps {
  readonly auth: AuthService;
  readonly settings: ApiSettings;
  readonly metrics: ServerMetrics;
  readonly logger: Logger;
  readonly limiters: {
    readonly registerPerIp: RateLimiter;
    readonly loginPerIp: RateLimiter;
    readonly loginFailures: LoginAttempts;
    readonly refreshPerIp: RateLimiter;
    /** M4.1: POST /api/auth/verify-email per client IP key (scaled like the other HTTP limits). */
    readonly verifyEmailPerIp: RateLimiter;
  };
  /** M4.1: `me` and `resend-verification` reload the account. */
  readonly accounts: Pick<AccountRepository, 'findById'>;
  /** M4.1: Bearer check of `me` and `resend-verification`. */
  readonly tokens: AccessTokenVerifier;
  /** M4.1: issue/verify tokens and hand e-mails to the mailer. */
  readonly verification: EmailVerificationService;
  /** M4.1: login auto-sends only when the account has no live token. */
  readonly emailVerifications: Pick<EmailVerificationRepository, 'hasActiveToken'>;
  /** M4.1: per-account send limits shared by register, login and resend. */
  readonly sender: VerificationSender;
  /** G1 (ADR 0098): what these routes answer a guest. */
  readonly guests: Pick<GuestService, 'view' | 'resend' | 'countTurned' | 'countTaken'>;
  /** Wall clock in epoch ms. */
  readonly now: () => number;
}

// --- verification sends (M4.1 §5.2) ---------------------------------------------------------

export type VerificationSendTrigger = 'register' | 'login' | 'refresh' | 'resend';

export type TrySendOutcome =
  | 'sent'
  | 'already_verified'
  | 'not_required'
  /** G1 (ADR 0098): never to a guest. */
  | 'guest'
  | { readonly limited: number; readonly result: 'cooldown' | 'daily_limit' };

export interface VerificationSender {
  /**
   * `guest` / `not_required` / `already_verified` short-circuit before any limit is counted; then the
   * per-account cooldown and daily limits (a daily rejection gives the cooldown hit back), then
   * `sendVerification`. A failure (DB) gives both hits back, counts `error` and rethrows.
   * Every outcome increments `verificationSends{trigger, result}`.
   */
  trySend(account: AccountView, trigger: VerificationSendTrigger): Promise<TrySendOutcome>;
}

export function createVerificationSender(deps: {
  readonly required: boolean;
  readonly service: Pick<EmailVerificationService, 'sendVerification'>;
  /** `{ max: 1, windowS: EMAIL_RESEND_COOLDOWN_S }` – never scaled by HTTP_RATE_LIMIT_SCALE. */
  readonly cooldown: RateLimiter;
  /** `{ max: EMAIL_RESEND_MAX_PER_DAY, windowS: 86400 }` – never scaled. */
  readonly daily: RateLimiter;
  readonly metrics: ServerMetrics;
}): VerificationSender {
  const { service, cooldown, daily, metrics } = deps;
  const count = (trigger: VerificationSendTrigger, result: string) =>
    metrics.verificationSends.inc({ trigger, result });

  return {
    async trySend(account, trigger) {
      if (account.guest) {
        count(trigger, 'guest');
        return 'guest';
      }
      if (!deps.required) {
        count(trigger, 'not_required');
        return 'not_required';
      }
      if (account.emailVerified) {
        count(trigger, 'already_verified');
        return 'already_verified';
      }
      const key = account.id;
      const first = cooldown.hit(key);
      if (!first.ok) {
        count(trigger, 'cooldown');
        return { limited: first.retryAfterS, result: 'cooldown' };
      }
      const day = daily.hit(key);
      if (!day.ok) {
        cooldown.release(key);
        count(trigger, 'daily_limit');
        return { limited: day.retryAfterS, result: 'daily_limit' };
      }
      let outcome: Awaited<ReturnType<EmailVerificationService['sendVerification']>>;
      try {
        outcome = await service.sendVerification(account);
      } catch (error) {
        // Nothing was sent: the attempt must not use up the account's sends.
        cooldown.release(key);
        daily.release(key);
        count(trigger, 'error');
        throw error;
      }
      if (outcome !== 'sent') {
        cooldown.release(key);
        daily.release(key);
      }
      count(trigger, outcome);
      return outcome;
    },
  };
}

/** `emailVerifications{result}` of a refused link. */
const VERIFY_RESULTS = {
  verification_token_expired: 'expired',
  verification_token_invalid: 'invalid',
  email_taken: 'taken',
} as const;

const local = (route: string) => route.slice(API_PATH_PREFIX.length);

export function sessionBody(session: IssuedSession): SessionResponse {
  return {
    accessToken: session.accessToken,
    expiresInS: session.expiresInS,
    account: session.account,
  };
}

export function mountAuthRoutes(router: Router, deps: AuthRouteDeps): void {
  const { auth, settings, metrics, logger, limiters, accounts, verification, sender } = deps;
  const required = settings.emailVerification.required;
  const bearer = requireBearer(deps.tokens, { banned: 'allow', guests: 'allow' });
  const verified = (result: string) => metrics.emailVerifications.inc({ result });
  const registration = (result: string) => metrics.authRegistrations.inc({ result });
  const login = (result: string) => metrics.authLogins.inc({ result });
  const refresh = (result: string) => metrics.authRefreshes.inc({ result });
  const limited = (route: string, count: (result: string) => void) => () => {
    metrics.httpRateLimited.inc({ route });
    count('rate_limited');
  };

  router.post(
    local(API_ROUTES.register),
    rateLimit(limiters.registerPerIp, clientRateLimitKey, limited('register', registration)),
    jsonBody(() => registration('invalid_request')),
    guarded(
      async (req, res) => {
        const body = RegisterRequestSchema.safeParse(req.body);
        if (!body.success) {
          registration('invalid_request');
          return sendError(res, 'invalid_request');
        }
        const credentials = checkCredentials(body.data, 'register');
        if (!credentials.ok) {
          registration('invalid_request');
          return sendError(res, credentials.error, credentials.params);
        }
        const result = await auth.register(credentials.email, credentials.password);
        if (!result.ok) {
          registration('email_taken');
          return sendError(res, 'email_taken');
        }
        registration('ok');
        // P1.2 (docs/milestones/P1.2.md §5.5): newcomer funnel, no per-account label.
        metrics.newcomerFunnel.inc({ step: 'account_created' });
        // M4.1: link #1 (counts in the account's send limits). Delivery runs in the background;
        // a failure here (DB) is logged and never changes the 201: the player can resend.
        try {
          await sender.trySend(result.account, 'register');
        } catch (err) {
          logger.error(
            { err: loggableError(err), accountId: result.account.id },
            'registration: verification e-mail not sent',
          );
        }
        res.status(201).json({ account: result.account } satisfies RegisterResponse);
      },
      () => registration('error'),
    ),
  );

  /**
   * M4.1: an unverified account without a live link (accounts from before M4.1, expired links) gets
   * one when a session starts or resumes: at login and at refresh (the client resumes a session
   * from the refresh cookie and then shows "we sent you a link"). Limits skip it silently;
   * nothing here can fail the login or the refresh.
   */
  async function autoSendForSession(
    account: AccountView,
    trigger: 'login' | 'refresh',
  ): Promise<void> {
    // G1 (ADR 0098): a guest has no address, only the link he asked for is ever mailed (guests/service.ts).
    if (!required || account.emailVerified || account.guest) return;
    try {
      if (await deps.emailVerifications.hasActiveToken(account.id, new Date(deps.now()))) return;
      await sender.trySend(account, trigger);
    } catch (err) {
      logger.error(
        { err: loggableError(err), accountId: account.id },
        `${trigger}: verification e-mail not sent`,
      );
    }
  }

  router.post(
    local(API_ROUTES.login),
    rateLimit(limiters.loginPerIp, clientRateLimitKey, limited('login', login)),
    jsonBody(() => login('invalid_request')),
    guarded(
      async (req, res) => {
        const body = LoginRequestSchema.safeParse(req.body);
        if (!body.success) {
          login('invalid_request');
          return sendError(res, 'invalid_request');
        }
        const credentials = checkCredentials(body.data, 'login');
        if (!credentials.ok) {
          // Unreachable for `login` (it only normalises), kept for exhaustiveness.
          login('invalid_request');
          return sendError(res, credentials.error, credentials.params);
        }
        const { email, password } = credentials;
        // The attempt is counted BEFORE the password is verified (reserve, then verify): parallel
        // requests cannot all pass a check whose count only grows after the slow argon2 verify.
        // A failure keeps the hit, a success clears it, an error takes it back.
        const address = clientLoginKey(req);
        const attempt = limiters.loginFailures.hit(email, address);
        if (!attempt.ok) {
          limited('login', login)();
          return sendRateLimited(res, attempt.retryAfterS);
        }

        let result: Awaited<ReturnType<AuthService['login']>>;
        try {
          result = await auth.login(email, password);
        } catch (error) {
          limiters.loginFailures.release(email, address);
          throw error;
        }
        if (!result.ok && result.error === 'invalid_credentials') {
          login('invalid_credentials');
          // Nothing identifying beyond the IP for failed logins (no e-mail in logs).
          logger.debug({ ip: clientIp(req) }, 'login failed');
          return sendError(res, 'invalid_credentials');
        }
        limiters.loginFailures.succeeded(email, address);
        if (!result.ok) {
          login('banned');
          return sendError(res, 'account_banned');
        }
        setRefreshCookie(req, res, result.session.refreshToken, settings);
        login('ok');
        await autoSendForSession(result.session.account, 'login');
        res.status(200).json(sessionBody(result.session));
      },
      () => login('error'),
    ),
  );

  router.post(
    local(API_ROUTES.refresh),
    (req, res, next) => {
      if (hasCsrfHeader(req)) return next();
      refresh('invalid_request');
      sendError(res, 'csrf_failed');
    },
    rateLimit(limiters.refreshPerIp, clientRateLimitKey, limited('refresh', refresh)),
    guarded(
      async (req, res) => {
        const result = await auth.refresh(readRefreshToken(req));
        refresh(result.ok ? 'ok' : result.outcome);
        if (result.ok) {
          setRefreshCookie(req, res, result.session.refreshToken, settings);
          const { record } = result;
          await autoSendForSession(result.session.account, 'refresh');
          const account = await deps.guests.view(record);
          res.status(200).json({ ...sessionBody(result.session), account });
          return;
        }
        // A conflict leaves the cookie alone: the browser already holds the successor.
        if (result.error !== 'refresh_conflict') clearRefreshCookie(req, res, settings);
        sendError(res, result.error);
      },
      () => refresh('error'),
    ),
  );

  // M4.1: the current account (e.g. the "I have confirmed" re-check). No rate limit, like
  // GET /api/characters.
  router.get(
    local(API_ROUTES.me),
    bearer,
    guarded(
      async (_req, res) => {
        const account = await accounts.findById(authenticatedAccountId(res));
        if (!account) return sendError(res, 'unauthorized');
        res.status(200).json({ account: await deps.guests.view(account) } satisfies MeResponse);
      },
      () => {},
    ),
  );

  // M4.1: confirms an address with the token from the link. No auth and no CSRF header: the token
  // is the secret and the caller's session is not touched. POST only (mail scanners prefetch GETs).
  router.post(
    local(API_ROUTES.verifyEmail),
    rateLimit(limiters.verifyEmailPerIp, clientRateLimitKey, limited('verify_email', verified)),
    jsonBody(() => verified('invalid_request')),
    guarded(
      async (req, res) => {
        const body = VerifyEmailRequestSchema.safeParse(req.body);
        if (!body.success) {
          verified('invalid_request');
          return sendError(res, 'invalid_request');
        }
        const result = await verification.verify(body.data.token);
        if (!result.ok) {
          if (result.error === 'email_taken') deps.guests.countTaken();
          verified(VERIFY_RESULTS[result.error]);
          return sendError(res, result.error);
        }
        verified(result.status);
        // P1.2: only the first confirmation counts (`already_verified` is a repeated click).
        if (result.turned) deps.guests.countTurned();
        else if (result.status === 'verified')
          metrics.newcomerFunnel.inc({ step: 'email_verified' });
        res.status(200).json({ status: result.status } satisfies VerifyEmailResponse);
      },
      () => verified('error'),
    ),
  );

  // M4.1: a new link for the authenticated account. The body is ignored. 204 also when already
  // verified or when verification is off (then nothing is sent).
  router.post(
    local(API_ROUTES.resendVerification),
    bearer,
    guarded(
      async (_req, res) => {
        const account = await accounts.findById(authenticatedAccountId(res));
        if (!account) return sendError(res, 'unauthorized');
        if (account.kind === 'guest') {
          const sent = await deps.guests.resend(account.id);
          if (sent.ok) return void res.status(204).end();
          if (sent.error !== 'rate_limited') return sendError(res, sent.error);
          metrics.httpRateLimited.inc({ route: 'resend_verification' });
          return sendRateLimited(res, sent.retryAfterS);
        }
        const outcome = await sender.trySend(accountView(account), 'resend');
        if (typeof outcome === 'object') {
          metrics.httpRateLimited.inc({ route: 'resend_verification' });
          return sendRateLimited(res, outcome.limited);
        }
        res.status(204).end();
      },
      () => {},
    ),
  );

  router.post(local(API_ROUTES.logout), async (req: Request, res: Response) => {
    if (!hasCsrfHeader(req)) return sendError(res, 'csrf_failed');
    clearRefreshCookie(req, res, settings);
    await auth.logout(readRefreshToken(req));
    res.status(204).end();
  });
}
