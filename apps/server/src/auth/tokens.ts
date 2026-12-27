import { jwtVerify, SignJWT } from 'jose';
import type { AccessClaims, AccessTokenService } from './types';

export interface AccessTokenOptions {
  /** JWT_SECRET (HS256). */
  secret: string;
  /** ACCESS_TOKEN_TTL_S. */
  ttlS: number;
  /** Epoch ms; default Date.now (tests inject a fixed clock). */
  now?: () => number;
}

/** Access-token issuer: iss `ronnage`, aud `ronnage-game`, sub = account id. */
export const ACCESS_TOKEN_ISSUER = 'ronnage';
export const ACCESS_TOKEN_AUDIENCE = 'ronnage-game';
/** Seconds of clock skew tolerated when checking `exp`/`iat`. */
export const ACCESS_TOKEN_CLOCK_TOLERANCE_S = 5;
/** Our tokens are ~250 characters; reject absurd input before any crypto. */
const MAX_TOKEN_LENGTH = 4096;

/**
 * jose-based HS256 access tokens (docs/milestones/M1.md §3.10). `verify` resolves null for any
 * invalid, expired, foreign (issuer/audience/algorithm/secret) or malformed token. It never looks at the account: whoever
 * lets somebody in verifies through `withCurrentCredentials`.
 */
export function createAccessTokenService(options: AccessTokenOptions): AccessTokenService {
  const { secret, ttlS } = options;
  const now = options.now ?? Date.now;
  if (secret.length === 0) throw new Error('createAccessTokenService: empty secret');
  if (!Number.isInteger(ttlS) || ttlS <= 0) {
    throw new Error('createAccessTokenService: ttlS must be a positive integer');
  }
  const key = new TextEncoder().encode(secret);

  async function sign(
    accountId: string,
    lifetimeS: number,
    claims: { bot?: true; epoch?: number },
  ) {
    const nowS = Math.floor(now() / 1000);
    const token = await new SignJWT(claims)
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(accountId)
      .setIssuer(ACCESS_TOKEN_ISSUER)
      .setAudience(ACCESS_TOKEN_AUDIENCE)
      .setIssuedAt(nowS)
      .setExpirationTime(nowS + lifetimeS)
      .sign(key);
    return { token, expiresInS: lifetimeS };
  }

  return {
    issue: (accountId, epoch) => sign(accountId, ttlS, { epoch }),
    issueBot: (accountId, botTtlS) => sign(accountId, botTtlS, { bot: true }),

    async verify(token): Promise<AccessClaims | null> {
      if (typeof token !== 'string' || token.length === 0 || token.length > MAX_TOKEN_LENGTH) {
        return null;
      }
      try {
        const { payload } = await jwtVerify(token, key, {
          algorithms: ['HS256'],
          issuer: ACCESS_TOKEN_ISSUER,
          audience: ACCESS_TOKEN_AUDIENCE,
          clockTolerance: ACCESS_TOKEN_CLOCK_TOLERANCE_S,
          currentDate: new Date(now()),
          requiredClaims: ['sub', 'exp'],
        });
        if (typeof payload.sub !== 'string' || payload.sub.length === 0) return null;
        if (typeof payload.exp !== 'number') return null;
        return {
          accountId: payload.sub,
          expiresAtMs: payload.exp * 1000,
          ...(payload.bot === undefined ? {} : { bot: true }),
          ...(typeof payload.epoch === 'number' ? { credentialsEpoch: payload.epoch } : {}),
        };
      } catch {
        return null;
      }
    },
  };
}
