/**
 * Account and session logic behind the auth endpoints (docs/milestones/M1.md §3.2–3.5, ADR 0005).
 * HTTP concerns (rate limits, cookies, CSRF, status codes) live in http/auth-routes.ts; this
 * service only talks to the repositories, the password hasher and the token service.
 */
import { randomUUID } from 'node:crypto';
import type { AccountView } from '@ronnage/protocol';
import type { Logger } from '../logger';
import type { PasswordHasher } from './password';
import { generateRefreshToken, hashRefreshToken, REFRESH_TOKEN_MAX_LENGTH } from './refresh';
import type {
  AccessTokenService,
  AccountRecord,
  AccountRepository,
  SessionRepository,
} from './types';

export interface AuthServiceDeps {
  readonly accounts: AccountRepository;
  readonly sessions: SessionRepository;
  readonly tokens: AccessTokenService;
  readonly passwords: PasswordHasher;
  /** Lifetime of a refresh token (cookie + session row); each rotation starts a new period. */
  readonly refreshTokenTtlS: number;
  /** A token rotated at most this long ago answers `refresh_conflict` instead of reuse. */
  readonly refreshReuseGraceS: number;
  /** Wall clock in epoch ms. */
  readonly now: () => number;
  readonly logger: Logger;
}

/** What login and refresh hand out; `refreshToken` goes only into the httpOnly cookie. */
export interface IssuedSession {
  readonly accessToken: string;
  readonly expiresInS: number;
  readonly account: AccountView;
  readonly refreshToken: string;
}

export type RegisterResult =
  { ok: true; account: AccountView } | { ok: false; error: 'email_taken' };

export type LoginResult =
  | { ok: true; session: IssuedSession }
  | { ok: false; error: 'invalid_credentials' | 'account_banned' };

/**
 * `outcome` is the metric label (`authRefreshes{result}`): `expired` (missing/unknown/expired/
 * revoked token, deleted or banned account, session older than the last password change), `reuse` (rotated token replayed after the grace
 * window: the family is revoked), `conflict` (concurrent rotation, nothing revoked).
 */
export type RefreshResult =
  /** `record`: the account as it was read, for what the view of a guest needs besides (`GuestService.view`). */
  | { ok: true; session: IssuedSession; record: AccountRecord }
  | {
      ok: false;
      error: 'session_expired' | 'account_banned' | 'refresh_conflict';
      outcome: 'expired' | 'reuse' | 'conflict';
    };

export interface AuthService {
  /** `email` must already be normalised and policy-checked (`checkCredentials(…, 'register')`). */
  register(email: string, password: string): Promise<RegisterResult>;
  /** Unknown e-mail and wrong password are indistinguishable (result and timing). */
  login(email: string, password: string): Promise<LoginResult>;
  refresh(refreshToken: string | undefined): Promise<RefreshResult>;
  /** Revokes the token's family if the token maps to a session; idempotent. */
  logout(refreshToken: string | undefined): Promise<void>;
}

/**
 * Wire view of an account (`emailVerified` = stored truth, also when verification is off). Of a guest (G1, ADR 0098) never the placeholder
 * address; `pendingEmail` is added by who asked for it (`GuestService.view`).
 */
export function accountView(account: AccountRecord): AccountView {
  if (account.kind === 'guest') {
    return { id: account.id, email: '', emailVerified: false, guest: true };
  }
  return { id: account.id, email: account.email, emailVerified: account.emailVerifiedAt !== null };
}

function isPlausibleToken(token: string | undefined): token is string {
  return typeof token === 'string' && token.length > 0 && token.length <= REFRESH_TOKEN_MAX_LENGTH;
}

export function createAuthService(deps: AuthServiceDeps): AuthService {
  const { accounts, sessions, tokens, passwords, logger } = deps;
  const ttlMs = deps.refreshTokenTtlS * 1000;
  const graceMs = deps.refreshReuseGraceS * 1000;

  const isBanned = (account: AccountRecord, nowMs: number) =>
    account.bannedUntil !== null && account.bannedUntil.getTime() > nowMs;

  async function issue(account: AccountRecord, refreshToken: string): Promise<IssuedSession> {
    const { token, expiresInS } = await tokens.issue(account.id, account.credentialsEpoch);
    return { accessToken: token, expiresInS, account: accountView(account), refreshToken };
  }

  return {
    async register(email, password) {
      const passwordHash = await passwords.hash(password);
      const created = await accounts.create({ email, passwordHash });
      if (!created.ok) return { ok: false, error: 'email_taken' };
      logger.info({ accountId: created.account.id }, 'account registered');
      return { ok: true, account: accountView(created.account) };
    },

    async login(email, password) {
      const account = await accounts.findByEmail(email);
      // M4.19 (ADR 0064), G1 (ADR 0098): nobody signs in as a bot or a guest; the answer looks like an unknown e-mail.
      if (account?.kind !== 'player') {
        await passwords.verifyDummy(password);
        return { ok: false, error: 'invalid_credentials' };
      }
      if (!(await passwords.verify(account.passwordHash, password))) {
        return { ok: false, error: 'invalid_credentials' };
      }
      const nowMs = deps.now();
      if (isBanned(account, nowMs)) return { ok: false, error: 'account_banned' };

      await sessions.deleteExpired(account.id, new Date(nowMs));
      const refreshToken = generateRefreshToken();
      await sessions.insert({
        tokenHash: hashRefreshToken(refreshToken),
        accountId: account.id,
        familyId: randomUUID(),
        expiresAt: new Date(nowMs + ttlMs),
        // The epoch read together with the hash just verified: if a reset committed meanwhile,
        // this session is born stale and its first refresh rejects it (ADR 0018).
        credentialsEpoch: account.credentialsEpoch,
      });
      logger.info({ accountId: account.id }, 'login');
      return { ok: true, session: await issue(account, refreshToken) };
    },

    async refresh(refreshToken) {
      const expired = { ok: false, error: 'session_expired', outcome: 'expired' } as const;
      const conflict = { ok: false, error: 'refresh_conflict', outcome: 'conflict' } as const;
      if (!isPlausibleToken(refreshToken)) return expired;

      const nowMs = deps.now();
      const now = new Date(nowMs);
      const tokenHash = hashRefreshToken(refreshToken);
      const row = await sessions.findByHash(tokenHash);
      if (!row || row.revokedAt !== null || row.expiresAt.getTime() <= nowMs) return expired;

      if (row.rotatedAt !== null) {
        if (nowMs - row.rotatedAt.getTime() <= graceMs) return conflict;
        await sessions.revokeFamily(row.familyId, now);
        logger.warn(
          { accountId: row.accountId, familyId: row.familyId },
          'refresh token reuse detected, session family revoked',
        );
        return { ok: false, error: 'session_expired', outcome: 'reuse' };
      }

      const account = await accounts.findById(row.accountId);
      if (account?.kind !== 'player' && account?.kind !== 'guest') {
        await sessions.revokeFamily(row.familyId, now);
        return expired;
      }
      if (isBanned(account, nowMs)) {
        await sessions.revokeFamily(row.familyId, now);
        return { ok: false, error: 'account_banned', outcome: 'expired' };
      }
      if (row.credentialsEpoch !== account.credentialsEpoch) {
        // The password changed after this family's login checked it (a login or rotation that
        // raced a password reset): the family must not survive the reset.
        await sessions.revokeFamily(row.familyId, now);
        logger.info(
          { accountId: row.accountId, familyId: row.familyId },
          'session predates a password change, family revoked',
        );
        return expired;
      }

      // G1 (ADR 0098): the key of a guest is not rotated. He has no password, so one lost answer would cost him the character. After he
      // registered, the first renewal rotates as for everybody.
      if (account.kind === 'guest') {
        const extended = await sessions.extend(tokenHash, new Date(nowMs + ttlMs), now);
        if (!extended) return expired;
        return { ok: true, session: await issue(account, refreshToken), record: account };
      }

      const successor = generateRefreshToken();
      const rotated = await sessions.rotate(
        tokenHash,
        { tokenHash: hashRefreshToken(successor), expiresAt: new Date(nowMs + ttlMs) },
        now,
      );
      if (!rotated) return conflict;
      return { ok: true, session: await issue(account, successor), record: account };
    },

    async logout(refreshToken) {
      if (!isPlausibleToken(refreshToken)) return;
      const row = await sessions.findByHash(hashRefreshToken(refreshToken));
      if (!row) return;
      await sessions.revokeFamily(row.familyId, new Date(deps.now()));
      logger.info({ accountId: row.accountId }, 'logout');
    },
  };
}
