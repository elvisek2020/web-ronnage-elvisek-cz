/**
 * Auth contracts (M1, ADR 0005). `AccessTokenVerifier` is what the zone room depends on (FROZEN:
 * the room writer codes against it); the repository interfaces are owned by the HTTP/auth writer
 * and may grow, but existing members keep their meaning.
 */

/** Verified claims of an access token. */
export interface AccessClaims {
  /** `sub` claim: account uuid. */
  readonly accountId: string;
  /** `exp` claim in epoch milliseconds. */
  readonly expiresAtMs: number;
}

/** Used by ZoneRoom.onAuth. Resolves null for any invalid, expired or malformed token (never throws for bad input). */
export interface AccessTokenVerifier {
  verify(token: string): Promise<AccessClaims | null>;
}

/** Issues access tokens (HTTP login/refresh); implemented together with the verifier. */
export interface AccessTokenService extends AccessTokenVerifier {
  /** Returns the compact JWS and its lifetime in seconds. */
  issue(accountId: string): Promise<{ token: string; expiresInS: number }>;
}

export interface AccountRecord {
  readonly id: string;
  /** Normalised (`normalizeEmail`). */
  readonly email: string;
  readonly passwordHash: string;
  readonly bannedUntil: Date | null;
  readonly createdAt: Date;
  /** M4.1: when the e-mail was confirmed; null = unverified. */
  readonly emailVerifiedAt: Date | null;
}

export interface AccountRepository {
  findByEmail(normalizedEmail: string): Promise<AccountRecord | null>;
  findById(id: string): Promise<AccountRecord | null>;
  /** `email_taken` when the (normalised) e-mail already exists (unique index, race-safe). */
  create(input: {
    email: string;
    passwordHash: string;
  }): Promise<{ ok: true; account: AccountRecord } | { ok: false; reason: 'email_taken' }>;
}

export interface SessionRecord {
  readonly tokenHash: string;
  readonly accountId: string;
  readonly familyId: string;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly rotatedAt: Date | null;
  readonly revokedAt: Date | null;
}

export interface SessionRepository {
  insert(session: {
    tokenHash: string;
    accountId: string;
    familyId: string;
    expiresAt: Date;
  }): Promise<void>;
  findByHash(tokenHash: string): Promise<SessionRecord | null>;
  /**
   * Atomically marks `tokenHash` rotated (only if not yet rotated or revoked) and inserts the
   * successor in the same family, in one transaction. False when another request won the race.
   */
  rotate(
    tokenHash: string,
    successor: { tokenHash: string; expiresAt: Date },
    now: Date,
  ): Promise<boolean>;
  /** Sets `revoked_at` on every not yet revoked row of the family. */
  revokeFamily(familyId: string, now: Date): Promise<void>;
  /** Housekeeping: deletes rows of the account whose `expires_at` < now. */
  deleteExpired(accountId: string, now: Date): Promise<void>;
}

// --- e-mail verification (M4.1, ADR 0011, docs/milestones/M4.1.md §4–5) -----------------------

/** Outcome of `EmailVerificationRepository.consume`. */
export type ConsumeVerificationResult =
  | { ok: true; accountId: string }
  /** `not_found`: unknown or superseded (deleted) token; `used`: already used; `expired`: past `expires_at`. */
  | { ok: false; reason: 'not_found' | 'used' | 'expired'; accountId?: string };

/**
 * Storage of one-time verification tokens (only SHA-256 hex hashes). Owned by the server-auth
 * writer; implementations: `persistence/email-verifications.ts` (Drizzle) and `persistence/memory.ts`.
 */
export interface EmailVerificationRepository {
  /**
   * One transaction: deletes the account's rows with `used_at IS NULL` (superseded links) or
   * `expires_at <= now`, then inserts the new row. Afterwards only this token can confirm the account.
   */
  issue(input: { accountId: string; tokenHash: string; expiresAt: Date }, now: Date): Promise<void>;
  /**
   * One transaction (`SELECT … FOR UPDATE` on the token row): unknown → `not_found`; `used_at` set →
   * `used`; `expires_at <= now` → `expired`; otherwise sets `used_at = now`, sets
   * `account.email_verified_at = now` (only when still null, `version + 1`) and deletes the
   * account's other unused tokens → `{ ok: true, accountId }`.
   */
  consume(tokenHash: string, now: Date): Promise<ConsumeVerificationResult>;
  /** True when the account has an unused token with `expires_at > now` (login auto-send skips then). */
  hasActiveToken(accountId: string, now: Date): Promise<boolean>;
}

/** Answer of the verification gate for an authenticated account id. */
export type EmailVerificationStatus = 'verified' | 'unverified' | 'unknown_account';

/**
 * What the character routes and the zone join ask before letting an account play (M4.1). With
 * EMAIL_VERIFICATION_REQUIRED=false the gate answers `verified` without touching the DB
 * (`createEmailVerificationGate(accounts, false)`), which keeps the pre-M4.1 behaviour.
 */
export interface EmailVerificationGate {
  status(accountId: string): Promise<EmailVerificationStatus>;
}
