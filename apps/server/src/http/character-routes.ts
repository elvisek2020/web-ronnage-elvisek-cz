/**
 * `/api/characters` (docs/milestones/M1.md §3.7–3.8; M4.1: only for verified e-mails) and M4.11
 * `DELETE /api/characters/:characterId` (ADR 0042, docs/milestones/M4.11.md §7).
 */
import {
  API_PATH_PREFIX,
  API_ROUTES,
  type CharacterListResponse,
  CreateCharacterRequestSchema,
  type CreateCharacterResponse,
  DeleteCharacterRequestSchema,
  NameCharacterRequestSchema,
  type NameCharacterResponse,
} from '@ronnage/protocol';
import type { Router } from 'express';
import type { AccessTokenVerifier, EmailVerificationGate } from '../auth/types';
import type { CharacterSaveBarrier } from '../characters/save-barrier';
import type { CharacterService } from '../characters/service';
import type { Logger } from '../logger';
import type { ServerMetrics } from '../metrics';
import {
  authenticatedAccountId,
  isGuestRequest,
  requireBearer,
  requireVerifiedEmail,
} from './bearer';
import { isUuid } from '../persistence/pg-errors';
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
  /**
   * M4.11: `deleteCharacterPerAccount`, keyed by account id. Optional so pre-M4.11 callers compile;
   * absent = DELETE is not mounted.
   */
  readonly deleteLimiter?: RateLimiter;
  /** G1: names somebody chooses for himself, keyed by account id (the rule of new characters). */
  readonly nameLimiter: RateLimiter;
  /** M4.2: absent = no waiting (HTTP-only tests). */
  readonly saveBarrier?: CharacterSaveBarrier;
  /** Wall clock (epoch ms): a ban in force. */
  readonly now: () => number;
}

export function mountCharacterRoutes(router: Router, deps: CharacterRouteDeps): void {
  const { characters, metrics, logger } = deps;
  const path = API_ROUTES.characters.slice(API_PATH_PREFIX.length);
  const bearer = requireBearer(deps.tokens, { now: deps.now });
  const bearerForList = requireBearer(deps.tokens, { now: deps.now, guests: 'allow' });
  const created = (result: string) => metrics.charactersCreated.inc({ result });
  const verifiedForList = requireVerifiedEmail(deps.emailGate);
  const verifiedForCreate = requireVerifiedEmail(deps.emailGate, () =>
    created('email_not_verified'),
  );

  router.get(
    path,
    bearerForList,
    verifiedForList,
    guarded(
      async (_req, res) => {
        const accountId = authenticatedAccountId(res);
        // Right after "Opustit svět" the leave save may still run: list the saved level (M4.2).
        await deps.saveBarrier?.waitFor(accountId, LEAVE_SAVE_WAIT_MS);
        const list = await characters.list(accountId, { guest: isGuestRequest(res) });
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
        // P1.2 (docs/milestones/P1.2.md §5.5): newcomer funnel. Since M4.9 (up to 3 characters
        // per account, M4.9.md §9) only the account's first character counts, so the step stays
        // per account like `account_created` / `email_verified`.
        if (result.firstOfAccount) metrics.newcomerFunnel.inc({ step: 'character_created' });
        logger.info({ accountId, characterId: result.character.id }, 'character created');
        res.status(201).json({ character: result.character } satisfies CreateCharacterResponse);
      },
      () => created('error'),
    ),
  );

  mountNameRoute(router, deps, bearer);
  if (deps.deleteLimiter) mountDeleteRoute(router, deps, deps.deleteLimiter, bearer);
}

/**
 * G1 (ADR 0098): `POST /api/characters/:characterId/name`, the own name of a character that still has a given one. In the same order as the
 * deletion below; a guest is refused by `bearer`.
 */
function mountNameRoute(
  router: Router,
  deps: CharacterRouteDeps,
  bearer: ReturnType<typeof requireBearer>,
): void {
  router.post(
    API_ROUTES.characterName.slice(API_PATH_PREFIX.length),
    bearer,
    requireVerifiedEmail(deps.emailGate),
    rateLimit(
      deps.nameLimiter,
      (_req, res) => authenticatedAccountId(res),
      () => deps.metrics.httpRateLimited.inc({ route: 'characters_name' }),
    ),
    jsonBody(() => {}),
    guarded(
      async (req, res) => {
        const characterId = req.params['characterId'];
        if (typeof characterId !== 'string' || !isUuid(characterId)) {
          return sendError(res, 'not_found');
        }
        const body = NameCharacterRequestSchema.safeParse(req.body);
        if (!body.success) return sendError(res, 'invalid_request');
        const accountId = authenticatedAccountId(res);
        await deps.saveBarrier?.waitFor(accountId, LEAVE_SAVE_WAIT_MS);
        const result = await deps.characters.chooseName(accountId, characterId, body.data.name);
        if (!result.ok) return sendError(res, result.error, result.params);
        deps.logger.info({ accountId, characterId }, 'character has its own name');
        res.status(200).json({ character: result.character } satisfies NameCharacterResponse);
      },
      () => {},
    ),
  );
}

/**
 * M4.11 (docs/milestones/M4.11.md §7.1): `DELETE /api/characters/:characterId`. Bearer → verified
 * e-mail → per-account limit (every request counts) → JSON body → id check (not a UUID = 404) →
 * schema → leave-save wait → service. No CSRF header: the access token lives only in client memory
 * and is never sent automatically by the browser (ADR 0042, like POST /api/characters).
 */
function mountDeleteRoute(
  router: Router,
  deps: CharacterRouteDeps,
  limiter: RateLimiter,
  bearer: ReturnType<typeof requireBearer>,
): void {
  const { characters, metrics, logger } = deps;
  const path = API_ROUTES.character.slice(API_PATH_PREFIX.length);
  const deleted = (result: string) => metrics.charactersDeleted.inc({ result });

  router.delete(
    path,
    bearer,
    requireVerifiedEmail(deps.emailGate, () => deleted('email_not_verified')),
    rateLimit(
      limiter,
      (_req, res) => authenticatedAccountId(res),
      () => {
        metrics.httpRateLimited.inc({ route: 'characters_delete' });
        deleted('rate_limited');
      },
    ),
    jsonBody(() => deleted('invalid_request')),
    guarded(
      async (req, res) => {
        const characterId = req.params['characterId'];
        if (typeof characterId !== 'string' || !isUuid(characterId)) {
          deleted('not_found');
          return sendError(res, 'not_found');
        }
        const body = DeleteCharacterRequestSchema.safeParse(req.body);
        if (!body.success) {
          deleted('invalid_request');
          return sendError(res, 'invalid_request');
        }
        const accountId = authenticatedAccountId(res);
        // A character that just left finishes its leave save first (M4.2 barrier); a character
        // still in the zone is refused by the deletion gate (409) either way.
        await deps.saveBarrier?.waitFor(accountId, LEAVE_SAVE_WAIT_MS);
        const result = await characters.delete(accountId, characterId, body.data.confirmName);
        if (!result.ok) {
          deleted(result.outcome);
          return sendError(res, result.error);
        }
        deleted('ok');
        logger.info({ accountId, characterId }, 'character deleted');
        res.status(204).end();
      },
      () => deleted('error'),
    ),
  );
}
