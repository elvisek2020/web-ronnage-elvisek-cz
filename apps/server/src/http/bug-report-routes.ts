/**
 * `POST /api/bug-report` (P1, ADR 0019, docs/milestones/P1.md §4.4): Bearer → per-account rate
 * limit (players only, staff report without one) → own JSON parser (32 kB, the router default of 16 kB is too small for a full report) →
 * Zod → `BugReportService.submit` → `201 {id}`. No e-mail verification gate: an unverified
 * account may report a problem too (ADR 0019).
 */
import {
  API_PATH_PREFIX,
  API_ROUTES,
  BUG_REPORT_LIMITS,
  BugReportRequestSchema,
  type BugReportResponse,
} from '@ronnage/protocol';
import { json, type RequestHandler, type Router } from 'express';
import type { AccessTokenVerifier } from '../auth/types';
import type { BugReportService } from '../bug-reports';
import { loggableError, type Logger } from '../logger';
import type { ServerMetrics } from '../metrics';
import type { ModerationRepository } from '../moderation/types';
import { authenticatedAccountId, requireBearer } from './bearer';
import { sendError } from './errors';
import { guarded, rateLimit } from './middleware';
import type { RateLimiter } from './rate-limit';

export interface BugReportRouteDeps {
  readonly service: BugReportService;
  /** Bearer check (`requireBearer`). Verification state is not checked (ADR 0019 §3). */
  readonly tokens: AccessTokenVerifier;
  /** `HttpRateLimits.bugReportPerAccount`, keyed by account id. */
  readonly limiter: RateLimiter;
  /** Role and ban read from the DB: `gm` and `admin` have no limit. Absent = everybody has it. */
  readonly staff?: Pick<ModerationRepository, 'staffStatusOf'>;
  /** Wall clock in epoch ms. */
  readonly now: () => number;
  readonly metrics: ServerMetrics;
  readonly logger: Logger;
}

const parseReportJson = json({
  limit: BUG_REPORT_LIMITS.bodyLimitBytes,
  strict: true,
  type: 'application/json',
});

/** Like `jsonBody`, with the route's own size cap: malformed or too large → `400 invalid_request`. */
function reportJsonBody(onInvalid: () => void): RequestHandler {
  return (req, res, next) => {
    parseReportJson(req, res, (error?: unknown) => {
      if (error) {
        onInvalid();
        sendError(res, 'invalid_request');
        return;
      }
      next();
    });
  };
}

export function mountBugReportRoutes(router: Router, deps: BugReportRouteDeps): void {
  const { service, metrics } = deps;
  const logger = deps.logger.child({ component: 'bug-report-routes' });
  const counted = (result: string) => metrics.bugReports.inc({ result });

  /** A failed read keeps the limit: the exemption is a comfort, never a reason for a 500. */
  const isStaff = async (accountId: string): Promise<boolean> => {
    try {
      const status = await deps.staff?.staffStatusOf(accountId, new Date(deps.now()));
      return !!status && status.role !== 'player' && status.bannedUntil === null;
    } catch (error) {
      logger.warn({ err: loggableError(error), accountId }, 'staff role not read');
      return false;
    }
  };

  router.post(
    API_ROUTES.bugReport.slice(API_PATH_PREFIX.length),
    requireBearer(deps.tokens, { banned: 'allow' }),
    rateLimit(
      deps.limiter,
      (_req, res) => authenticatedAccountId(res),
      () => {
        metrics.httpRateLimited.inc({ route: 'bug_report' });
        counted('rate_limited');
      },
      isStaff,
    ),
    reportJsonBody(() => counted('invalid_request')),
    guarded(
      async (req, res) => {
        const body = BugReportRequestSchema.safeParse(req.body);
        if (!body.success) {
          counted('invalid_request');
          return sendError(res, 'invalid_request');
        }
        const accountId = authenticatedAccountId(res);
        let record;
        try {
          record = await service.submit({
            accountId,
            request: body.data,
            userAgent: req.get('user-agent'),
          });
        } catch (error) {
          // Logged here without the query parameters (they hold the description, ADR 0019).
          counted('error');
          logger.error({ err: loggableError(error), accountId }, 'bug report not stored');
          return sendError(res, 'server_error');
        }
        counted('ok');
        logger.debug({ reportId: record.id }, 'bug report accepted');
        res.status(201).json({ id: record.id } satisfies BugReportResponse);
      },
      () => counted('error'),
    ),
  );
}
