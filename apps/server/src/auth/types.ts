/**
 * Auth contracts (M1, ADR 0005). `AccessTokenVerifier` is what the zone room depends on (FROZEN:
 * the room writer codes against it); the repository interfaces are owned by the HTTP/auth writer
 * and may grow, but existing members keep their meaning.
 */

import type { AccountKind } from '../persistence/schema';

export type { AccountKind };

/** Verified claims of an access token. */
export interface AccessClaims {
  /** `sub` claim: account uuid. */
  readonly accountId: string;
  /** `exp` claim in epoch milliseconds. */
  readonly expiresAtMs: number;
  /**
   * M4.19 (ADR 0064): the token was issued for a bot of the server: good for the zone room only, every
   * route of the HTTP API answers 401 (`requireBearer`). Absent = a player.
   */
  readonly bot?: true;
  /** `AccountRecord.credentialsEpoch` the token was issued under; absent = a token from before the claim, or of a bot. */
  readonly credentialsEpoch?: number;
  /** `account.banned_until` as read together with the epoch (`withCurrentCredentials`); absent = nobody looked. */
  readonly bannedUntil?: Date | null;
  /** G1 (ADR 0098): the account is one of a guest, as read together with the epoch (`withCurrentCredentials`), never a claim of the token itself. */
  readonly guest?: true;
}

/** Used by ZoneRoom.onAuth. Resolves null for any invalid, expired or malformed token (never throws for bad input). */
export interface AccessTokenVerifier {
  verify(token: string): Promise<AccessClaims | null>;
}

/** Issues access tokens (HTTP login/refresh); implemented together with the verifier. */
export interface AccessTokenService extends AccessTokenVerifier {
  /**
   * Returns the compact JWS and its lifetime in seconds. `credentialsEpoch` = the one of the account as it was read before
   * its password or session was checked: a reset that commits meanwhile makes the token worthless at once.
   */
  issue(
    accountId: string,
    credentialsEpoch: number,
  ): Promise<{ token: string; expiresInS: number }>;
  /** M4.19: a token with the claim `bot`, valid `ttlS` seconds (`BOTS_API_LIMITS.accessTokenTtlS`). */
  issueBot(accountId: string, ttlS: number): Promise<{ token: string; expiresInS: number }>;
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
  /**
   * P1 (ADR 0018): bumped by every password change. Sessions carry the epoch their login read
   * before checking the password; refresh rejects a session whose epoch differs.
   */
  readonly credentialsEpoch: number;
  /**
   * M4.19 (ADR 0064): a `bot` never logs in, refreshes, resets a password or gets an e-mail. G1 (ADR 0098): a `guest` only refreshes, and his
   * `email` is a placeholder that nobody may see or mail.
   */
  readonly kind: AccountKind;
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
  /** P1: `AccountRecord.credentialsEpoch` read by the family's login (successors copy it). */
  readonly credentialsEpoch: number;
}

export interface SessionRepository {
  insert(session: {
    tokenHash: string;
    accountId: string;
    familyId: string;
    expiresAt: Date;
    /** The account's `credentialsEpoch` as read before the password was verified. */
    credentialsEpoch: number;
  }): Promise<void>;
  findByHash(tokenHash: string): Promise<SessionRecord | null>;
  /**
   * Atomically marks `tokenHash` rotated (only if not yet rotated or revoked) and inserts the
   * successor in the same family with the same `credentialsEpoch`, in one transaction. False when
   * another request won the race.
   */
  rotate(
    tokenHash: string,
    successor: { tokenHash: string; expiresAt: Date },
    now: Date,
  ): Promise<boolean>;
  /**
   * G1 (ADR 0098): the key of a guest is not rotated, its row only lives longer: sets `expires_at` of a row that is neither rotated, revoked
   * nor expired at `now`. False when there is no such row (signed out or banned meanwhile).
   */
  extend(tokenHash: string, expiresAt: Date, now: Date): Promise<boolean>;
  /** Sets `revoked_at` on every not yet revoked row of the family. */
  revokeFamily(familyId: string, now: Date): Promise<void>;
  /** At a login: deletes rows of the account whose `expires_at` < now. */
  deleteExpired(accountId: string, now: Date): Promise<void>;
  /**
   * Housekeeping: deletes rows whose `expires_at` < `before`, for whoever stays signed in and never logs in again (every refresh adds a row).
   * Never those of a guest: when he is removed is counted from the end of his key (`GuestRepository`), and they go with his account. Returns
   * how many.
   */
  deleteStale(before: Date): Promise<number>;
}

// --- e-mail verification (M4.1, ADR 0011, docs/milestones/M4.1.md §4–5) -----------------------

/** Outcome of `EmailVerificationRepository.consume`. */
export type ConsumeVerificationResult =
  /** `turned` (G1): it was the link of a guest, whose account is one of a player from now on. */
  | { ok: true; accountId: string; turned?: true }
  /**
   * `not_found`: unknown or superseded (deleted) token; `used`: already used; `expired`: past `expires_at`; `email_taken` (G1): somebody else
   * confirmed the address of the claim first, everything rolled back and the guest is whole.
   */
  | { ok: false; reason: 'not_found' | 'used' | 'expired' | 'email_taken'; accountId?: string };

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
   * G1 (ADR 0098): a token with a claim (`claim_email`, `claim_password_hash`) turns its guest into a player in the same transaction
   * (`GuestRepository.turn`) and both columns are emptied; an account that is no guest any more is left alone and the answer is `used`.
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

// --- password reset (P1, ADR 0018, docs/milestones/P1.md §3.3) -------------------------------

/** Non-locking look-up of a reset token (`PasswordResetRepository.peek`). */
export type PeekPasswordResetResult =
  | { ok: true; accountId: string }
  /** `not_found`: unknown or superseded (deleted); `used`: already used; `expired`: past `expires_at`. */
  | { ok: false; reason: 'not_found' | 'used' | 'expired' };

/** Outcome of `PasswordResetRepository.consume`. */
export type ConsumePasswordResetResult =
  | {
      ok: true;
      accountId: string;
      /** True when this reset also confirmed the e-mail (`email_verified_at` was null). */
      verifiedNow: boolean;
      /** Session rows that got `revoked_at` (every not yet revoked refresh token of the account). */
      sessionsRevoked: number;
    }
  | { ok: false; reason: 'not_found' | 'used' | 'expired' };

/**
 * Storage of one-time password reset tokens (only SHA-256 hex hashes). Implementations:
 * `persistence/password-resets.ts` (Drizzle) and `persistence/memory.ts`
 * (`createMemoryPasswordResetRepository`).
 */
export interface PasswordResetRepository {
  /**
   * One transaction: deletes the account's rows with `used_at IS NULL` or `expires_at <= now`,
   * then inserts the new row. Afterwards only this token can reset the password (newest link wins).
   */
  issue(input: { accountId: string; tokenHash: string; expiresAt: Date }, now: Date): Promise<void>;
  /**
   * Plain SELECT (no lock), used before the slow argon2 hash so an invalid token costs no hashing:
   * unknown → `not_found`, `used_at` set → `used`, `expires_at <= now` → `expired`.
   */
  peek(tokenHash: string, now: Date): Promise<PeekPasswordResetResult>;
  /**
   * One transaction (`SELECT … FOR UPDATE` on the token row, re-checked: `not_found` / `used` /
   * `expired` as in `peek`); otherwise: `used_at = now`; `account.password_hash = passwordHash`,
   * `email_verified_at = COALESCE(email_verified_at, now)`, `credentials_epoch + 1`,
   * `version + 1`; deletes the account's
   * other unused reset tokens and its unused e-mail verification tokens; sets `revoked_at = now`
   * on every session row of the account with `revoked_at IS NULL` → `{ ok: true, … }`. Two
   * parallel consumes of one token: exactly one `ok`, the other `used`.
   */
  consume(tokenHash: string, passwordHash: string, now: Date): Promise<ConsumePasswordResetResult>;
  /**
   * Housekeeping: deletes rows whose `expires_at <= before` or `used_at <= before`. Returns the
   * number of deleted rows.
   */
  deleteStale(before: Date): Promise<number>;
}
