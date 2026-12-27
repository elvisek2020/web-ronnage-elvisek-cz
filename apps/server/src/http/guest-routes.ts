/**
 * G1 (ADR 0098, docs/milestones/G1.md §3): `POST /api/guest` (a character without an account, answers like a login) and
 * `POST /api/guest/account` (the account a guest wants; the link in the e-mail makes it).
 */
import {
  API_PATH_PREFIX,
  API_ROUTES,
  checkCredentials,
  GuestAccountRequestSchema,
  type GuestAccountResponse,
  GuestRequestSchema,
  type GuestResponse,
} from '@ronnage/protocol';
import type { Router } from 'express';
import type { AccessTokenVerifier } from '../auth/types';
import type { GuestService } from '../guests/service';
import type { ServerMetrics } from '../metrics';
import type { GuestStartResult } from '../metrics/guest-metrics';
import { sessionBody } from './auth-routes';
import { authenticatedAccountId, requireBearer } from './bearer';
import { clientLoginKey, clientRateLimitKey } from './client-ip';
import { hasCsrfHeader, setRefreshCookie } from './cookies';
import { sendError, sendRateLimited } from './errors';
import { guarded, jsonBody, rateLimit } from './middleware';
import type { RateLimiter } from './rate-limit';
import type { ApiSettings } from './types';

export interface GuestRouteDeps {
  readonly guests: GuestService;
  readonly settings: ApiSettings;
  readonly tokens: AccessTokenVerifier;
  readonly metrics: ServerMetrics;
  readonly limiters: {
    /** `guestPerIp`: guests who really started, by `clientLoginKey`. */
    readonly guestPerIp: RateLimiter;
    /** Every request, with the rule of a login: what is refused must not ask the database for ever. */
    readonly attemptPerIp: RateLimiter;
    /** The one of registration: a guest who asks for an account is a registration too. */
    readonly registerPerIp: RateLimiter;
  };
  /** Wall clock in epoch ms. */
  readonly now: () => number;
}

export function mountGuestRoutes(router: Router, deps: GuestRouteDeps): void {
  const { guests, metrics, limiters } = deps;
  const started = (result: GuestStartResult) => metrics.guestStarts.inc({ result });

  router.post(
    API_ROUTES.guest.slice(API_PATH_PREFIX.length),
    (req, res, next) => {
      if (hasCsrfHeader(req)) return next();
      started('invalid');
      sendError(res, 'csrf_failed');
    },
    rateLimit(limiters.attemptPerIp, clientRateLimitKey, () => {
      metrics.httpRateLimited.inc({ route: 'guest' });
      started('address');
    }),
    jsonBody(() => started('invalid')),
    guarded(
      async (req, res) => {
        const body = GuestRequestSchema.safeParse(req.body);
        if (!body.success) {
          started('invalid');
          return sendError(res, 'invalid_request');
        }
        // Counted before the work, so parallel requests cannot all pass; whoever gets no character gets his hit back.
        const address = clientLoginKey(req);
        const hit = limiters.guestPerIp.hit(address);
        if (!hit.ok) {
          metrics.httpRateLimited.inc({ route: 'guest' });
          started('address');
          return sendRateLimited(res, hit.retryAfterS);
        }
        let outcome: Awaited<ReturnType<GuestService['start']>>;
        try {
          outcome = await guests.start(body.data);
        } catch (error) {
          limiters.guestPerIp.release(address);
          throw error;
        }
        if (!outcome.ok) {
          limiters.guestPerIp.release(address);
          started(outcome.result);
          return sendError(res, outcome.error, outcome.params);
        }
        const { session, character } = outcome;
        setRefreshCookie(req, res, session.refreshToken, deps.settings);
        started('ok');
        res.status(201).json({ ...sessionBody(session), character } satisfies GuestResponse);
      },
      () => started('error'),
    ),
  );

  router.post(
    API_ROUTES.guestAccount.slice(API_PATH_PREFIX.length),
    requireBearer(deps.tokens, { now: deps.now, guests: 'allow' }),
    rateLimit(limiters.registerPerIp, clientRateLimitKey, () =>
      metrics.httpRateLimited.inc({ route: 'guest_account' }),
    ),
    jsonBody(() => {}),
    guarded(
      async (req, res) => {
        const body = GuestAccountRequestSchema.safeParse(req.body);
        if (!body.success) return sendError(res, 'invalid_request');
        const credentials = checkCredentials(body.data, 'register');
        if (!credentials.ok) return sendError(res, credentials.error, credentials.params);
        const result = await guests.askAccount(authenticatedAccountId(res), credentials);
        if (result.ok) {
          res.status(202).json({ account: result.account } satisfies GuestAccountResponse);
          return;
        }
        if (result.error !== 'rate_limited') return sendError(res, result.error);
        metrics.httpRateLimited.inc({ route: 'guest_account' });
        sendRateLimited(res, result.retryAfterS);
      },
      () => {},
    ),
  );
}
