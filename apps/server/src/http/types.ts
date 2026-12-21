/**
 * Dependencies of the HTTP API router mounted at `/api` (M1). Owned by the HTTP/auth writer; the
 * shape may grow, but `GameServerDeps.api` stays optional so room-only tests need none of it.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import type { PasswordHasher } from '../auth/password';
import type { AccessTokenService, AccountRepository, SessionRepository } from '../auth/types';
import type { CharacterRepository } from '../characters/types';
import type { Logger } from '../logger';
import type { ServerMetrics } from '../metrics';

/** Fixed-window limit: at most `max` hits per `windowS` seconds per key. */
export interface RateLimitRule {
  readonly max: number;
  readonly windowS: number;
}

/** Defaults in docs/milestones/M1.md §3.9 (`DEFAULT_HTTP_RATE_LIMITS` in http/rate-limit.ts). */
export interface HttpRateLimits {
  readonly registerPerIp: RateLimitRule;
  readonly loginPerIp: RateLimitRule;
  /** Counts only failed logins; a successful login clears the e-mail's counter. */
  readonly loginFailuresPerEmail: RateLimitRule;
  readonly refreshPerIp: RateLimitRule;
  readonly createCharacterPerAccount: RateLimitRule;
}

export interface ApiSettings {
  readonly serverVersion: string;
  readonly refreshTokenTtlS: number;
  readonly refreshReuseGraceS: number;
  readonly cookieSecure: 'auto' | 'true' | 'false';
  readonly rateLimits: HttpRateLimits;
}

export interface ApiDeps {
  readonly accounts: AccountRepository;
  readonly sessions: SessionRepository;
  readonly characters: CharacterRepository;
  readonly tokens: AccessTokenService;
  readonly content: ContentBundle;
  readonly metrics: ServerMetrics;
  readonly logger: Logger;
  readonly settings: ApiSettings;
  /** Wall clock in epoch ms (injectable for tests). Default `Date.now`. */
  readonly now?: () => number;
  /** Password hashing; default argon2id (`createPasswordHasher`). Tests may inject a cheap one. */
  readonly passwords?: PasswordHasher;
}
