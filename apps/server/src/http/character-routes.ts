/** `/api/characters` (docs/milestones/M1.md §3.7–3.8; M4.1: only for verified e-mails). */
import {
  API_PATH_PREFIX,
  API_ROUTES,
  type CharacterListResponse,
  CreateCharacterRequestSchema,
  type CreateCharacterResponse,
} from '@ronnage/protocol';
import type { Router } from 'express';
import type { AccessTokenVerifier, EmailVerificationGate } from '../auth/types';
import type { CharacterSaveBarrier } from '../characters/save-barrier';
import type { CharacterService } from '../characters/service';
import type { Logger } from '../logger';
import type { ServerMetrics } from '../metrics';
import { authenticatedAccountId, requireBearer, requireVerifiedEmail } from './bearer';
import { sendError } from './errors';
import { guarded, jsonBody, rateLimit } from './middleware';
import type { RateLimiter } from './rate-limit';

/**
 * M4.2 §7.2: how long `GET /api/characters` waits for the final save of a character of the account
 * that is leaving the world (server constant, not a game number; docs/CONTRACTS.md). A leave save
 * normally takes a few milliseconds; after the timeout the list is served as it is.
 */
export const LEAVE_SAVE_WAIT_MS = 2000;

export interface CharacterRouteDeps {
  readonly characters: CharacterService;
  readonly tokens: AccessTokenVerifier;
  /** M4.1: unverified accounts get `403 email_not_verified`. */
  readonly emailGate: EmailVerificationGate;
  readonly metrics: ServerMetrics;
  readonly logger: Logger;
  readonly createLimiter: RateLimiter;
  /** M4.2: absent = no waiting (HTTP-only tests). */
  readonly saveBarrier?: CharacterSaveBarrier;
}

export function mountCharacterRoutes(router: Router, deps: CharacterRouteDeps): void {
  const { characters, metrics, logger } = deps;
  const path = API_ROUTES.characters.slice(API_PATH_PREFIX.length);
  const bearer = requireBearer(deps.tokens);
  const created = (result: string) => metrics.charactersCreated.inc({ result });
  const verifiedForList = requireVerifiedEmail(deps.emailGate);
  const verifiedForCreate = requireVerifiedEmail(deps.emailGate, () =>
    created('email_not_verified'),
  );

  router.get(
    path,
    bearer,
    verifiedForList,
    guarded(
      async (_req, res) => {
        const accountId = authenticatedAccountId(res);
        // Right after "Opustit svět" the leave save may still run: list the saved level (M4.2).
        await deps.saveBarrier?.waitFor(accountId, LEAVE_SAVE_WAIT_MS);
        const list = await characters.list(accountId);
        res.status(200).json(list satisfies CharacterListResponse);
      },
      () => {},
    ),
  );

  router.post(
    path,
    bearer,
    verifiedForCreate,
    rateLimit(
      deps.createLimiter,
      (_req, res) => authenticatedAccountId(res),
      () => {
        metrics.httpRateLimited.inc({ route: 'characters' });
        created('rate_limited');
      },
    ),
    jsonBody(() => created('invalid_request')),
    guarded(
      async (req, res) => {
        const body = CreateCharacterRequestSchema.safeParse(req.body);
        if (!body.success) {
          created('invalid_request');
          return sendError(res, 'invalid_request');
        }
        const accountId = authenticatedAccountId(res);
        const result = await characters.create(accountId, body.data);
        if (!result.ok) {
          created(result.outcome);
          return sendError(res, result.error, result.params);
        }
        created('ok');
        // P1.2 (docs/milestones/P1.2.md §5.5): newcomer funnel (every created character counts).
        metrics.newcomerFunnel.inc({ step: 'character_created' });
        logger.info({ accountId, characterId: result.character.id }, 'character created');
        res.status(201).json({ character: result.character } satisfies CreateCharacterResponse);
      },
      () => created('error'),
    ),
  );
}
