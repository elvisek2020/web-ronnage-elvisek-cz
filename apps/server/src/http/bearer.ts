import type { Request, RequestHandler, Response } from 'express';
import type { AccessTokenVerifier } from '../auth/types';
import { sendError } from './errors';

const BEARER_PATTERN = /^Bearer[ ]+([A-Za-z0-9._~+/-]+=*)[ ]*$/i;

/** Account id stored by `requireBearer` (only call after it ran). */
export function authenticatedAccountId(res: Response): string {
  const accountId: unknown = res.locals.accountId;
  if (typeof accountId !== 'string') throw new Error('requireBearer did not run');
  return accountId;
}

/** `Authorization: Bearer <access token>` → `res.locals.accountId`, else `401 unauthorized`. */
export function requireBearer(tokens: AccessTokenVerifier): RequestHandler {
  return async (req: Request, res: Response, next) => {
    const match = BEARER_PATTERN.exec(req.get('authorization') ?? '');
    const claims = match?.[1] ? await tokens.verify(match[1]) : null;
    if (!claims) return sendError(res, 'unauthorized');
    res.locals.accountId = claims.accountId;
    next();
  };
}
