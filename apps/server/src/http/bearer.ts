import type { Request, RequestHandler, Response } from 'express';
import type { AccessTokenVerifier, EmailVerificationGate } from '../auth/types';
import { sendError } from './errors';

const BEARER_PATTERN = /^Bearer[ ]+([A-Za-z0-9._~+/-]+=*)[ ]*$/i;

/** Account id stored by `requireBearer` (only call after it ran). */
export function authenticatedAccountId(res: Response): string {
  const accountId: unknown = res.locals.accountId;
  if (typeof accountId !== 'string') throw new Error('requireBearer did not run');
  return accountId;
}

/**
 * `Authorization: Bearer <access token>` → `res.locals.accountId`, else `401 unauthorized`. M4.19 (ADR 0064):
 * the token of a bot is good for the zone room only.
 */
export function requireBearer(tokens: AccessTokenVerifier): RequestHandler {
  return async (req: Request, res: Response, next) => {
    const match = BEARER_PATTERN.exec(req.get('authorization') ?? '');
    const claims = match?.[1] ? await tokens.verify(match[1]) : null;
    if (!claims || claims.bot) return sendError(res, 'unauthorized');
    res.locals.accountId = claims.accountId;
    next();
  };
}

/**
 * M4.1 (ADR 0011): only after `requireBearer`. Asks the verification gate (DB, every request):
 * `unverified` → `403 email_not_verified` (and `onRejected`, for metrics), `unknown_account` →
 * `401 unauthorized`. A gate failure reaches the router's error handler (`500 server_error`).
 */
export function requireVerifiedEmail(
  gate: EmailVerificationGate,
  onRejected: () => void = () => {},
): RequestHandler {
  return async (_req: Request, res: Response, next) => {
    let status;
    try {
      status = await gate.status(authenticatedAccountId(res));
    } catch (error) {
      next(error);
      return;
    }
    if (status === 'unknown_account') return sendError(res, 'unauthorized');
    if (status === 'unverified') {
      onRejected();
      return sendError(res, 'email_not_verified');
    }
    next();
  };
}
