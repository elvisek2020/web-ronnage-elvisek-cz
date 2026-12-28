/**
 * M4.19 (ADR 0065, docs/milestones/M4.19.md §7): `GET /api/hall-of-fame?character=<uuid>`. Bearer →
 * verified e-mail (names of players are for who may play, as in `/api/characters`; a guest plays too and has no e-mail, so he reads
 * without one, and never stands in it) → per-account rate limit → boards from the cache (fame/service.ts).
 */
import { API_PATH_PREFIX, API_ROUTES, type HallOfFameResponse } from '@ronnage/protocol';
import type { Router } from 'express';
import { z } from 'zod';
import type { AccessTokenVerifier, EmailVerificationGate } from '../auth/types';
import { createHallOfFameService } from '../fame/service';
import type { HallOfFameRepository } from '../fame/types';
import type { Logger } from '../logger';
import type { ServerMetrics } from '../metrics';
import {
  authenticatedAccountId,
  isGuestRequest,
  requireBearer,
  requireVerifiedEmail,
} from './bearer';
import { sendError } from './errors';
import { rateLimit } from './middleware';
import type { RateLimiter } from './rate-limit';

export interface HallOfFameRouteDeps {
  readonly repository: HallOfFameRepository;
  readonly tokens: AccessTokenVerifier;
  readonly emailGate: EmailVerificationGate;
  /** `HttpRateLimits.hallOfFamePerAccount`, keyed by account id. */
  readonly limiter: RateLimiter;
  /** `balance.progression.xp_to_next` (`xpPct`). */
  readonly xpToNext: readonly number[];
  readonly now: () => number;
  readonly metrics: ServerMetrics;
  readonly logger: Logger;
}

const QuerySchema = z.object({ character: z.uuid().toLowerCase().optional() });

export function mountHallOfFameRoutes(router: Router, deps: HallOfFameRouteDeps): void {
  const service = createHallOfFameService(deps);
  const verified = requireVerifiedEmail(deps.emailGate);
  router.get(
    API_ROUTES.hallOfFame.slice(API_PATH_PREFIX.length),
    requireBearer(deps.tokens, { now: deps.now, guests: 'allow' }),
    (req, res, next) => (isGuestRequest(res) ? next() : verified(req, res, next)),
    rateLimit(
      deps.limiter,
      (_req, res) => authenticatedAccountId(res),
      () => deps.metrics.httpRateLimited.inc({ route: 'hall_of_fame' }),
    ),
    async (req, res) => {
      const query = QuerySchema.safeParse(req.query);
      if (!query.success) return sendError(res, 'invalid_request');
      let body: HallOfFameResponse;
      try {
        body = await service.read(authenticatedAccountId(res), query.data.character ?? null);
      } catch {
        return sendError(res, 'server_error'); // logged by the service
      }
      res.status(200).json(body);
    },
  );
}
