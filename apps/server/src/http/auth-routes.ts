/** `/api/auth/*` (docs/milestones/M1.md §3.2–3.5). */
import {
  API_PATH_PREFIX,
  API_ROUTES,
  checkCredentials,
  CSRF_HEADER,
  CSRF_HEADER_VALUE,
  LoginRequestSchema,
  RegisterRequestSchema,
  type RegisterResponse,
  type SessionResponse,
} from '@ronnage/protocol';
import type { Request, Response, Router } from 'express';
import type { AuthService, IssuedSession } from '../auth/service';
import type { Logger } from '../logger';
import type { ServerMetrics } from '../metrics';
import { clientIp, clientRateLimitKey } from './client-ip';
import { clearRefreshCookie, readRefreshToken, setRefreshCookie } from './cookies';
import { sendError, sendRateLimited } from './errors';
import { guarded, jsonBody, rateLimit } from './middleware';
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
    readonly loginFailuresPerEmail: RateLimiter;
    readonly refreshPerIp: RateLimiter;
  };
}

const local = (route: string) => route.slice(API_PATH_PREFIX.length);

function hasCsrfHeader(req: Request): boolean {
  return req.get(CSRF_HEADER) === CSRF_HEADER_VALUE;
}

function sessionBody(session: IssuedSession): SessionResponse {
  return {
    accessToken: session.accessToken,
    expiresInS: session.expiresInS,
    account: session.account,
  };
}

export function mountAuthRoutes(router: Router, deps: AuthRouteDeps): void {
  const { auth, settings, metrics, logger, limiters } = deps;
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
        res.status(201).json({ account: result.account } satisfies RegisterResponse);
      },
      () => registration('error'),
    ),
  );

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
        // A failure keeps the hit, a success clears the e-mail's window, an error takes it back.
        const attempt = limiters.loginFailuresPerEmail.hit(email);
        if (!attempt.ok) {
          limited('login', login)();
          return sendRateLimited(res, attempt.retryAfterS);
        }

        let result: Awaited<ReturnType<AuthService['login']>>;
        try {
          result = await auth.login(email, password);
        } catch (error) {
          limiters.loginFailuresPerEmail.release(email);
          throw error;
        }
        if (!result.ok && result.error === 'invalid_credentials') {
          login('invalid_credentials');
          // Nothing identifying beyond the IP for failed logins (no e-mail in logs).
          logger.debug({ ip: clientIp(req) }, 'login failed');
          return sendError(res, 'invalid_credentials');
        }
        limiters.loginFailuresPerEmail.reset(email);
        if (!result.ok) {
          login('banned');
          return sendError(res, 'account_banned');
        }
        setRefreshCookie(req, res, result.session.refreshToken, settings);
        login('ok');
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
          res.status(200).json(sessionBody(result.session));
          return;
        }
        // A conflict leaves the cookie alone: the browser already holds the successor.
        if (result.error !== 'refresh_conflict') clearRefreshCookie(req, res, settings);
        sendError(res, result.error);
      },
      () => refresh('error'),
    ),
  );

  router.post(local(API_ROUTES.logout), async (req: Request, res: Response) => {
    if (!hasCsrfHeader(req)) return sendError(res, 'csrf_failed');
    clearRefreshCookie(req, res, settings);
    await auth.logout(readRefreshToken(req));
    res.status(204).end();
  });
}
