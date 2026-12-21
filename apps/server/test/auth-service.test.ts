import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { hashRefreshToken } from '../src/auth/refresh';
import { createAuthService, type IssuedSession } from '../src/auth/service';
import { createAccessTokenService } from '../src/auth/tokens';
import { createMemoryAccountRepository, createMemorySessionRepository } from '../src/persistence';
import {
  fakePasswordHasher,
  manualClock,
  TEST_JWT_SECRET,
  testEmail,
  testPassword,
} from './support-http';

const TTL_S = 3600;
const GRACE_S = 10;

function setup() {
  const clock = manualClock();
  const accounts = createMemoryAccountRepository({ now: clock.now });
  const sessions = createMemorySessionRepository({ now: clock.now });
  const tokens = createAccessTokenService({ secret: TEST_JWT_SECRET, ttlS: 900, now: clock.now });
  const auth = createAuthService({
    accounts,
    sessions,
    tokens,
    passwords: fakePasswordHasher(),
    refreshTokenTtlS: TTL_S,
    refreshReuseGraceS: GRACE_S,
    now: clock.now,
    logger: pino({ level: 'silent' }),
  });
  return { clock, accounts, sessions, tokens, auth };
}

async function registeredLogin(ctx: ReturnType<typeof setup>): Promise<IssuedSession> {
  const email = testEmail();
  const password = testPassword();
  expect((await ctx.auth.register(email, password)).ok).toBe(true);
  const login = await ctx.auth.login(email, password);
  if (!login.ok) throw new Error(`login failed: ${login.error}`);
  return login.session;
}

describe('AuthService register/login', () => {
  it('registers once per e-mail', async () => {
    const { auth } = setup();
    const email = testEmail();
    const first = await auth.register(email, testPassword());
    expect(first).toMatchObject({ ok: true, account: { email } });
    expect(await auth.register(email, testPassword())).toEqual({ ok: false, error: 'email_taken' });
  });

  it('logs in: verifiable access token and a stored hashed refresh session', async () => {
    const ctx = setup();
    const session = await registeredLogin(ctx);
    expect(session.expiresInS).toBe(900);
    expect(await ctx.tokens.verify(session.accessToken)).toMatchObject({
      accountId: session.account.id,
    });
    const [row] = ctx.sessions.all();
    expect(row).toMatchObject({
      tokenHash: hashRefreshToken(session.refreshToken),
      accountId: session.account.id,
      rotatedAt: null,
      revokedAt: null,
    });
    expect(row?.expiresAt.getTime()).toBe(ctx.clock.now() + TTL_S * 1000);
    expect(ctx.sessions.all().some((r) => r.tokenHash === session.refreshToken)).toBe(false);
  });

  it('answers the same error for an unknown e-mail and a wrong password', async () => {
    const { auth } = setup();
    const email = testEmail();
    await auth.register(email, testPassword());
    const wrongPassword = await auth.login(email, testPassword());
    const unknown = await auth.login(testEmail(), testPassword());
    expect(wrongPassword).toEqual({ ok: false, error: 'invalid_credentials' });
    expect(unknown).toEqual(wrongPassword);
  });

  it('reports a ban only after a correct password', async () => {
    const ctx = setup();
    const email = testEmail();
    const password = testPassword();
    const registered = await ctx.auth.register(email, password);
    if (!registered.ok) throw new Error('register failed');
    ctx.accounts.setBannedUntil(registered.account.id, new Date(ctx.clock.now() + 60_000));
    expect(await ctx.auth.login(email, testPassword())).toEqual({
      ok: false,
      error: 'invalid_credentials',
    });
    expect(await ctx.auth.login(email, password)).toEqual({ ok: false, error: 'account_banned' });
    ctx.clock.advance(61_000);
    expect((await ctx.auth.login(email, password)).ok).toBe(true);
  });

  it('deletes the account’s expired sessions on login', async () => {
    const ctx = setup();
    const email = testEmail();
    const password = testPassword();
    await ctx.auth.register(email, password);
    await ctx.auth.login(email, password);
    ctx.clock.advance(TTL_S * 1000 + 1);
    await ctx.auth.login(email, password);
    expect(ctx.sessions.all()).toHaveLength(1);
  });
});

describe('AuthService refresh rotation', () => {
  it('rotates: new token, old row marked rotated, same family', async () => {
    const ctx = setup();
    const session = await registeredLogin(ctx);
    ctx.clock.advance(1000);
    const refreshed = await ctx.auth.refresh(session.refreshToken);
    if (!refreshed.ok) throw new Error(`refresh failed: ${refreshed.error}`);
    expect(refreshed.session.refreshToken).not.toBe(session.refreshToken);
    expect(await ctx.tokens.verify(refreshed.session.accessToken)).not.toBeNull();

    const old = await ctx.sessions.findByHash(hashRefreshToken(session.refreshToken));
    const next = await ctx.sessions.findByHash(hashRefreshToken(refreshed.session.refreshToken));
    expect(old?.rotatedAt?.getTime()).toBe(ctx.clock.now());
    expect(next).toMatchObject({ familyId: old?.familyId, rotatedAt: null, revokedAt: null });
    expect(next?.expiresAt.getTime()).toBe(ctx.clock.now() + TTL_S * 1000);
  });

  it('answers refresh_conflict for a token rotated within the grace window (no revocation)', async () => {
    const ctx = setup();
    const session = await registeredLogin(ctx);
    const refreshed = await ctx.auth.refresh(session.refreshToken);
    if (!refreshed.ok) throw new Error('refresh failed');
    ctx.clock.advance(GRACE_S * 1000);
    expect(await ctx.auth.refresh(session.refreshToken)).toEqual({
      ok: false,
      error: 'refresh_conflict',
      outcome: 'conflict',
    });
    expect(ctx.sessions.all().every((row) => row.revokedAt === null)).toBe(true);
    expect((await ctx.auth.refresh(refreshed.session.refreshToken)).ok).toBe(true);
  });

  it('detects reuse after the grace window and revokes the whole family', async () => {
    const ctx = setup();
    const session = await registeredLogin(ctx);
    const refreshed = await ctx.auth.refresh(session.refreshToken);
    if (!refreshed.ok) throw new Error('refresh failed');
    ctx.clock.advance(GRACE_S * 1000 + 1);
    expect(await ctx.auth.refresh(session.refreshToken)).toEqual({
      ok: false,
      error: 'session_expired',
      outcome: 'reuse',
    });
    expect(ctx.sessions.all().every((row) => row.revokedAt !== null)).toBe(true);
    expect(await ctx.auth.refresh(refreshed.session.refreshToken)).toMatchObject({
      ok: false,
      error: 'session_expired',
      outcome: 'expired',
    });
  });

  it('keeps other families alive when one is revoked', async () => {
    const ctx = setup();
    const email = testEmail();
    const password = testPassword();
    await ctx.auth.register(email, password);
    const a = await ctx.auth.login(email, password);
    const b = await ctx.auth.login(email, password);
    if (!a.ok || !b.ok) throw new Error('login failed');
    await ctx.auth.logout(a.session.refreshToken);
    expect((await ctx.auth.refresh(a.session.refreshToken)).ok).toBe(false);
    expect((await ctx.auth.refresh(b.session.refreshToken)).ok).toBe(true);
  });

  it('rejects missing, unknown and expired tokens', async () => {
    const ctx = setup();
    const session = await registeredLogin(ctx);
    const expired = { ok: false, error: 'session_expired', outcome: 'expired' };
    expect(await ctx.auth.refresh(undefined)).toEqual(expired);
    expect(await ctx.auth.refresh('')).toEqual(expired);
    expect(await ctx.auth.refresh('unknown-token')).toEqual(expired);
    expect(await ctx.auth.refresh('x'.repeat(500))).toEqual(expired);
    ctx.clock.advance(TTL_S * 1000);
    expect(await ctx.auth.refresh(session.refreshToken)).toEqual(expired);
  });

  it('lets exactly one of two concurrent refreshes win', async () => {
    const ctx = setup();
    const session = await registeredLogin(ctx);
    const results = await Promise.all([
      ctx.auth.refresh(session.refreshToken),
      ctx.auth.refresh(session.refreshToken),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toMatchObject({ error: 'refresh_conflict' });
  });

  it('revokes the family and answers account_banned when the account got banned', async () => {
    const ctx = setup();
    const session = await registeredLogin(ctx);
    ctx.accounts.setBannedUntil(session.account.id, new Date(ctx.clock.now() + 60_000));
    expect(await ctx.auth.refresh(session.refreshToken)).toMatchObject({
      ok: false,
      error: 'account_banned',
    });
    expect(ctx.sessions.all().every((row) => row.revokedAt !== null)).toBe(true);
  });
});

describe('AuthService credentials epoch (P1, ADR 0018)', () => {
  it('a login whose password check races a password change is born stale', async () => {
    const clock = manualClock();
    const accounts = createMemoryAccountRepository({ now: clock.now });
    const sessions = createMemorySessionRepository({ now: clock.now });
    const tokens = createAccessTokenService({ secret: TEST_JWT_SECRET, ttlS: 900, now: clock.now });
    const base = fakePasswordHasher();
    let releaseVerify: () => void = () => undefined;
    let verifyStarted: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      verifyStarted = resolve;
    });
    let gate = false;
    const auth = createAuthService({
      accounts,
      sessions,
      tokens,
      passwords: {
        ...base,
        verify: async (hash, password) => {
          if (gate) {
            verifyStarted();
            await new Promise<void>((resolve) => {
              releaseVerify = resolve;
            });
          }
          return base.verify(hash, password);
        },
      },
      refreshTokenTtlS: TTL_S,
      refreshReuseGraceS: GRACE_S,
      now: clock.now,
      logger: pino({ level: 'silent' }),
    });
    const email = testEmail();
    const oldPassword = testPassword();
    const registered = await auth.register(email, oldPassword);
    if (!registered.ok) throw new Error('register failed');
    const accountId = registered.account.id;

    gate = true;
    const racingLogin = auth.login(email, oldPassword);
    await started;
    // The reset commits while the login still checks the old hash.
    accounts.setPasswordHash(accountId, 'fake$changed');
    expect(sessions.revokeAllForAccount(accountId, new Date(clock.now()))).toBe(0);
    releaseVerify();
    const login = await racingLogin;
    if (!login.ok) throw new Error('the racing login verified the old hash and must succeed');
    expect(sessions.all()).toHaveLength(1);
    expect(sessions.all()[0]?.credentialsEpoch).toBe(0);
    expect((await accounts.findById(accountId))?.credentialsEpoch).toBe(1);

    expect(await auth.refresh(login.session.refreshToken)).toMatchObject({
      ok: false,
      error: 'session_expired',
      outcome: 'expired',
    });
    expect(sessions.all().every((row) => row.revokedAt !== null)).toBe(true);
  });

  it('rotation copies the epoch; a password change kills the successor too', async () => {
    const ctx = setup();
    const session = await registeredLogin(ctx);
    const rotated = await ctx.auth.refresh(session.refreshToken);
    if (!rotated.ok) throw new Error('rotation failed');
    expect(ctx.sessions.all().map((row) => row.credentialsEpoch)).toEqual([0, 0]);
    // A password change that did not see the successor row (rotation racing the reset).
    ctx.accounts.setPasswordHash(session.account.id, 'fake$changed');
    expect(await ctx.auth.refresh(rotated.session.refreshToken)).toMatchObject({
      ok: false,
      error: 'session_expired',
    });
    expect(ctx.sessions.all().every((row) => row.revokedAt !== null)).toBe(true);
  });

  it('logins after the change carry the new epoch and refresh normally', async () => {
    const ctx = setup();
    const email = testEmail();
    const password = testPassword();
    const registered = await ctx.auth.register(email, password);
    if (!registered.ok) throw new Error('register failed');
    ctx.accounts.setPasswordHash(registered.account.id, `fake$${password}`);
    const login = await ctx.auth.login(email, password);
    if (!login.ok) throw new Error('login failed');
    expect(ctx.sessions.all()[0]?.credentialsEpoch).toBe(1);
    expect((await ctx.auth.refresh(login.session.refreshToken)).ok).toBe(true);
  });
});

describe('AuthService logout', () => {
  it('revokes the family and is idempotent', async () => {
    const ctx = setup();
    const session = await registeredLogin(ctx);
    await ctx.auth.logout(session.refreshToken);
    await ctx.auth.logout(session.refreshToken);
    await ctx.auth.logout(undefined);
    await ctx.auth.logout('unknown');
    expect(ctx.sessions.all().every((row) => row.revokedAt !== null)).toBe(true);
    expect(await ctx.auth.refresh(session.refreshToken)).toMatchObject({ ok: false });
  });
});
