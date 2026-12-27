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

/** G1 (ADR 0098): whether the caller is a guest; only a route that says `guests: 'allow'` ever sees one. After `requireBearer`. */
export function isGuestRequest(res: Response): boolean {
  return res.locals.guest === true;
}

/**
 * What a route does with somebody who was banned while his access token still lives, and (G1, ADR 0098) with a guest: 403
 * `guest_not_allowed`, unless it says `guests: 'allow'`, so a route written later is closed to him by itself.
 */
export type BannedRule = ({ readonly banned: 'allow' } | { readonly now: () => number }) & {
  readonly guests?: 'allow';
};

/**
 * `Authorization: Bearer <access token>` → `res.locals.accountId`, else `401 unauthorized`. M4.19 (ADR 0064):
 * the token of a bot is good for the zone room only. With `now` a banned account gets `403 account_banned`; `banned: 'allow'`
 * is for the routes that stay open to it on purpose (its own account, a bug report). The ban comes with the token
 * (`AccessClaims.bannedUntil`), never through the e-mail gate: `onAuth` asks the same gate and knows three answers only.
 * A guest (`AccessClaims.guest`) gets `403 guest_not_allowed` wherever the rule does not let him in.
 */
export function requireBearer(tokens: AccessTokenVerifier, rule: BannedRule): RequestHandler {
  return async (req: Request, res: Response, next) => {
    const match = BEARER_PATTERN.exec(req.get('authorization') ?? '');
    let claims;
    try {
      claims = match?.[1] ? await tokens.verify(match[1]) : null;
    } catch (error) {
      next(error);
      return;
    }
    if (!claims || claims.bot) return sendError(res, 'unauthorized');
    if ('now' in rule && claims.bannedUntil && claims.bannedUntil.getTime() > rule.now()) {
      return sendError(res, 'account_banned');
    }
    if (claims.guest && rule.guests !== 'allow') return sendError(res, 'guest_not_allowed');
    res.locals.accountId = claims.accountId;
    res.locals.guest = claims.guest === true;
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
