/**
 * `POST /api/auth/password-reset/{request,confirm}` (P1, ADR 0018, docs/milestones/P1.md §3.5).
 * No auth and no CSRF header on either (no cookie is read or written: the caller's refresh cookie
 * stays untouched and simply stops working at the next refresh after a reset).
 */
import {
  API_PATH_PREFIX,
  API_ROUTES,
  PasswordResetConfirmRequestSchema,
  PasswordResetRequestSchema,
} from '@ronnage/protocol';
import type { Router } from 'express';
import type { PasswordResetService } from '../auth/password-reset';
import { type Logger, loggableError } from '../logger';
import type { ServerMetrics } from '../metrics';
import { clientRateLimitKey } from './client-ip';
import { sendError } from './errors';
import { guarded, jsonBody, rateLimit } from './middleware';
import type { LoginAttempts } from './login-attempts';
import type { RateLimiter } from './rate-limit';

export interface PasswordResetRouteDeps {
  readonly service: PasswordResetService;
  readonly metrics: ServerMetrics;
  readonly logger: Logger;
  readonly limiters: {
    /** Per client IP key (`clientRateLimitKey`), scaled by HTTP_RATE_LIMIT_SCALE. */
    readonly requestPerIp: RateLimiter;
    readonly confirmPerIp: RateLimiter;
    /**
     * The login route's failed-login limits (shared instance): a successful reset clears the
     * account's e-mail so the new password works at once.
     */
    readonly loginFailures: LoginAttempts;
  };
}

const local = (route: string) => route.slice(API_PATH_PREFIX.length);

export function mountPasswordResetRoutes(router: Router, deps: PasswordResetRouteDeps): void {
  const { service, metrics, limiters } = deps;
  const logger = deps.logger.child({ component: 'password-reset-routes' });
  const requested = (result: string) => metrics.passwordResetRequests.inc({ result });
  const confirmed = (result: string) => metrics.passwordResets.inc({ result });
  const limited = (route: string, count: (result: string) => void) => () => {
    metrics.httpRateLimited.inc({ route });
    count('rate_limited');
  };

  // Always 204 (ADR 0018 §2): the answer leaves before any account look-up, so neither the body
  // nor the timing tells whether the address has an account. The service counts its own outcome.
  router.post(
    local(API_ROUTES.passwordResetRequest),
    rateLimit(
      limiters.requestPerIp,
      clientRateLimitKey,
      limited('password_reset_request', requested),
    ),
    jsonBody(() => requested('invalid_request')),
    (req, res) => {
      const body = PasswordResetRequestSchema.safeParse(req.body);
      if (!body.success) {
        requested('invalid_request');
        sendError(res, 'invalid_request');
        return;
      }
      res.status(204).end();
      service.request(body.data.email).catch((err: unknown) => {
        // Never the address.
        logger.error({ err: loggableError(err) }, 'password reset request failed');
      });
    },
  );

  router.post(
    local(API_ROUTES.passwordResetConfirm),
    rateLimit(
      limiters.confirmPerIp,
      clientRateLimitKey,
      limited('password_reset_confirm', confirmed),
    ),
    jsonBody(() => confirmed('invalid_request')),
    guarded(
      async (req, res) => {
        const body = PasswordResetConfirmRequestSchema.safeParse(req.body);
        if (!body.success) {
          confirmed('invalid_request');
          return sendError(res, 'invalid_request');
        }
        const result = await service.confirm(body.data.token, body.data.password);
        if (!result.ok) {
          switch (result.error) {
            case 'reset_token_invalid':
              confirmed('invalid');
              return sendError(res, result.error);
            case 'reset_token_expired':
              confirmed('expired');
              return sendError(res, result.error);
            case 'password_too_short':
            case 'password_too_long':
              confirmed('password_invalid');
              return sendError(res, result.error, result.params);
          }
        }
        // The new password must work at once, even after failed logins with the old one.
        if (result.email !== '') limiters.loginFailures.passwordReset(result.email);
        confirmed('ok');
        res.status(204).end();
      },
      () => confirmed('error'),
    ),
  );
}
