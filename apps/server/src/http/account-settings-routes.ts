/**
 * M4.16 (ADR 0056, docs/milestones/M4.16.md §9): `GET` and `PUT /api/settings`, the settings that follow
 * the player. Bearer → per-account rate limit → (PUT) own JSON parser (24 kB) → Zod → byte limit per
 * section → repository. No e-mail verification gate, like bug reports: the settings exist before the
 * first character. The content is the client's own and is never logged.
 */
import {
  ACCOUNT_SETTINGS_LIMITS,
  type AccountSettingsResponse,
  API_PATH_PREFIX,
  API_ROUTES,
  PutAccountSettingsRequestSchema,
} from '@ronnage/protocol';
import { json, type RequestHandler, type Router } from 'express';
import {
  type AccountSettingRecord,
  type AccountSettingsRepository,
  changedAtOf,
  isStorableSection,
} from '../account-settings';
import type { AccessTokenVerifier } from '../auth/types';
import { loggableError, type Logger } from '../logger';
import type { ServerMetrics } from '../metrics';
import { authenticatedAccountId, requireBearer } from './bearer';
import { sendError } from './errors';
import { guarded, rateLimit } from './middleware';
import type { RateLimiter } from './rate-limit';

export interface AccountSettingsRouteDeps {
  readonly repository: AccountSettingsRepository;
  readonly tokens: AccessTokenVerifier;
  /** `HttpRateLimits.settingsReadPerAccount` / `settingsWritePerAccount`, keyed by account id. */
  readonly readLimiter: RateLimiter;
  readonly writeLimiter: RateLimiter;
  /** Wall clock (epoch ms). */
  readonly now: () => number;
  readonly metrics: ServerMetrics;
  readonly logger: Logger;
}

const parseSettingsJson = json({
  limit: ACCOUNT_SETTINGS_LIMITS.bodyLimitBytes,
  strict: true,
  type: 'application/json',
});

/** Ages instead of times: the clock of the device does not matter. */
function responseOf(
  records: readonly AccountSettingRecord[],
  nowMs: number,
): AccountSettingsResponse {
  return {
    sections: records.map(({ section, characterId, format, data, changedAt }) => ({
      section,
      ...(characterId === null ? {} : { characterId }),
      format,
      ageMs: Math.max(0, nowMs - changedAt.getTime()),
      data,
    })),
  };
}

export function mountAccountSettingsRoutes(router: Router, deps: AccountSettingsRouteDeps): void {
  const { repository, metrics, now } = deps;
  const logger = deps.logger.child({ component: 'account-settings-routes' });
  const path = API_ROUTES.accountSettings.slice(API_PATH_PREFIX.length);
  const bearer = requireBearer(deps.tokens, { now: deps.now, guests: 'allow' });

  const mount = (method: 'get' | 'put', limiter: RateLimiter, handlers: RequestHandler[]) => {
    const limited = rateLimit(
      limiter,
      (_req, res) => authenticatedAccountId(res),
      () => {
        metrics.httpRateLimited.inc({ route: 'account_settings' });
        metrics.comfort.accountSettings.inc({ method, result: 'rate_limited' });
      },
    );
    router[method](path, bearer, limited, ...handlers);
  };
  const counted = (method: 'get' | 'put', result: string) =>
    metrics.comfort.accountSettings.inc({ method, result });

  mount('get', deps.readLimiter, [
    guarded(
      async (_req, res) => {
        const accountId = authenticatedAccountId(res);
        let records;
        try {
          records = await repository.list(accountId);
        } catch (error) {
          counted('get', 'error');
          logger.error({ err: loggableError(error), accountId }, 'account settings not read');
          return sendError(res, 'server_error');
        }
        counted('get', 'ok');
        res.status(200).json(responseOf(records, now()));
      },
      () => counted('get', 'error'),
    ),
  ]);

  mount('put', deps.writeLimiter, [
    (req, res, next) => {
      parseSettingsJson(req, res, (error?: unknown) => {
        if (!error) return next();
        counted('put', 'invalid_request');
        sendError(res, 'invalid_request');
      });
    },
    guarded(
      async (req, res) => {
        const body = PutAccountSettingsRequestSchema.safeParse(req.body);
        if (!body.success || !body.data.sections.every(isStorableSection)) {
          counted('put', 'invalid_request');
          return sendError(res, 'invalid_request');
        }
        const accountId = authenticatedAccountId(res);
        const receivedMs = now();
        const { sections } = body.data;
        let records;
        try {
          records = await repository.save(
            accountId,
            sections.map((change) => ({
              section: change.section,
              characterId: 'characterId' in change ? change.characterId.toLowerCase() : null,
              format: change.format,
              data: change.data,
              changedAt: changedAtOf(change, receivedMs),
            })),
          );
        } catch (error) {
          counted('put', 'error');
          logger.error(
            { err: loggableError(error), accountId, sections: sections.length },
            'account settings not stored',
          );
          return sendError(res, 'server_error');
        }
        counted('put', 'ok');
        logger.debug({ accountId, sections: records.length }, 'account settings stored');
        res.status(200).json(responseOf(records, now()));
      },
      () => counted('put', 'error'),
    ),
  ]);
}
