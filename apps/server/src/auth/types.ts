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
