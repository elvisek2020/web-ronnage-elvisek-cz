/**
 * Router mounted at `/api` (docs/milestones/M1.md §3): auth, public meta, characters.
 * Conventions: `Cache-Control: no-store` on every response, errors as
 * `{ error: { code, i18nKey, params? } }`, unknown routes `404 not_found`, unexpected failures
 * `500 server_error` (logged, never echoed). Secrets, passwords, tokens and e-mails are never
 * logged.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import {
  API_PATH_PREFIX,
  API_ROUTES,
  type MetaResponse,
  PROTOCOL_VERSION,
} from '@ronnage/protocol';
import { type ErrorRequestHandler, Router } from 'express';
import { createPasswordHasher } from '../auth/password';
import { createAuthService } from '../auth/service';
import { createCharacterService } from '../characters/service';
import { mountAuthRoutes } from './auth-routes';
import { mountCharacterRoutes } from './character-routes';
import { sendError } from './errors';
import { createRateLimiter } from './rate-limit';
import type { ApiDeps } from './types';

/** GET /api/meta body; content is immutable for the process lifetime, so it is built once. */
export function buildMeta(content: ContentBundle, serverVersion: string): MetaResponse {
  const rules = content.balance.character;
  return {
    serverVersion,
    protocolVersion: PROTOCOL_VERSION,
    classes: Object.values(content.classes)
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((c) => ({
        id: c.id,
        nameKey: c.name_key,
        descriptionKey: c.description_key,
        color: c.appearance.color,
      })),
    character: {
      maxPerAccount: rules.max_per_account,
      nameMinLength: rules.name.min_length,
      nameMaxLength: rules.name.max_length,
      reservedNames: [...rules.reserved_names],
    },
  };
}

export function createApiRouter(deps: ApiDeps): Router {
  const { settings, metrics } = deps;
  const now = deps.now ?? Date.now;
  const logger = deps.logger.child({ component: 'api' });
  const limits = settings.rateLimits;
  const meta = buildMeta(deps.content, settings.serverVersion);

  const auth = createAuthService({
    accounts: deps.accounts,
    sessions: deps.sessions,
    tokens: deps.tokens,
    passwords: deps.passwords ?? createPasswordHasher(),
    refreshTokenTtlS: settings.refreshTokenTtlS,
    refreshReuseGraceS: settings.refreshReuseGraceS,
    now,
    logger,
  });
  const characters = createCharacterService({
    characters: deps.characters,
    content: deps.content,
  });

  const router = Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    next();
  });

  mountAuthRoutes(router, {
    auth,
    settings,
    metrics,
    logger,
    limiters: {
      registerPerIp: createRateLimiter(limits.registerPerIp, now),
      loginPerIp: createRateLimiter(limits.loginPerIp, now),
      loginFailuresPerEmail: createRateLimiter(limits.loginFailuresPerEmail, now),
      refreshPerIp: createRateLimiter(limits.refreshPerIp, now),
    },
  });

  router.get(API_ROUTES.meta.slice(API_PATH_PREFIX.length), (_req, res) => {
    res.status(200).json(meta);
  });

  mountCharacterRoutes(router, {
    characters,
    tokens: deps.tokens,
    metrics,
    logger,
    createLimiter: createRateLimiter(limits.createCharacterPerAccount, now),
  });

  router.use((_req, res) => sendError(res, 'not_found'));

  const onError: ErrorRequestHandler = (error: unknown, req, res, next) => {
    logger.error({ err: error, method: req.method, path: req.path }, 'api request failed');
    if (res.headersSent) {
      next(error);
      return;
    }
    sendError(res, 'server_error');
  };
  router.use(onError);
  return router;
}
