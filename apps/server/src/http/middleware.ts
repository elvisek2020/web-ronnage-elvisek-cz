import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { json } from 'express';
import { sendError, sendRateLimited } from './errors';
import type { RateLimiter } from './rate-limit';

/** Router-level body size cap (docs/milestones/M1.md §3.1). */
export const JSON_BODY_LIMIT = '16kb';

const parseJson = json({ limit: JSON_BODY_LIMIT, strict: true, type: 'application/json' });

/**
 * `express.json` for one route, run after its rate limit. Malformed JSON, a too large body or an
 * unsupported encoding answers `400 invalid_request` (and calls `onInvalid` for metrics). A body
 * with another content type stays `undefined` and fails the route's Zod schema instead.
 */
export function jsonBody(onInvalid: () => void): RequestHandler {
  return (req, res, next) => {
    parseJson(req, res, (error?: unknown) => {
      if (error) {
        onInvalid();
        sendError(res, 'invalid_request');
        return;
      }
      next();
    });
  };
}

/**
 * Fixed-window limit keyed by `keyOf(req, res)`; a rejection calls `onLimited` and answers 429.
 * `isExempt` is asked only about a request the limit would refuse; it must not reject.
 */
export function rateLimit(
  limiter: RateLimiter,
  keyOf: (req: Request, res: Response) => string,
  onLimited: () => void,
  isExempt?: (key: string) => Promise<boolean>,
): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    const key = keyOf(req, res);
    const result = limiter.hit(key);
    if (result.ok || (isExempt && (await isExempt(key)))) {
      next();
      return;
    }
    onLimited();
    sendRateLimited(res, result.retryAfterS);
  };
}

/**
 * Wraps an async handler so an unexpected exception first calls `onError` (metrics) and then
 * reaches the router's error handler (`500 server_error`).
 */
export function guarded(
  handler: (req: Request, res: Response) => Promise<void>,
  onError: () => void,
): RequestHandler {
  return async (req, res, next) => {
    try {
      await handler(req, res);
    } catch (error) {
      onError();
      next(error);
    }
  };
}
