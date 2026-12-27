/**
 * M4.19 (ADR 0064, docs/milestones/M4.19.md §3): the account of a bot is no way in for a person. It has no
 * password, gets no session and no mail, and the token issued for it opens nothing of the HTTP API.
 */
import { API_ROUTES } from '@ronnage/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { hashRefreshToken } from '../src/auth/refresh';
import { createAccessTokenService } from '../src/auth/tokens';
import { BOT_PASSWORD_HASH } from '../src/bots/types';
import {
  type ApiHarness,
  createApiHarness,
  fakePasswordHasher,
  manualClock,
  request,
  type RunningApi,
  startApiServer,
  TEST_JWT_SECRET,
  testEmail,
  testPassword,
} from './support-http';

const running: RunningApi[] = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((api) => api.close()));
});

async function start(): Promise<{ harness: ApiHarness; baseUrl: string }> {
  const harness = createApiHarness({ passwords: fakePasswordHasher() });
  const api = await startApiServer(harness.deps);
  running.push(api);
  return { harness, baseUrl: api.baseUrl };
}

/** An account that could log in, turned into a bot: the refusals must not depend on the missing password. */
async function botWithPassword(harness: ApiHarness) {
  const email = testEmail('bot');
  const password = testPassword();
  const passwordHash = await fakePasswordHasher().hash(password);
  const created = await harness.accounts.create({ email, passwordHash });
  if (!created.ok) throw new Error('not created');
  harness.accounts.setEmailVerifiedAt(created.account.id, new Date(harness.clock.now()));
  harness.accounts.setKind(created.account.id, 'bot');
  return { email, password, id: created.account.id };
}

describe('access tokens of bots', () => {
  it('carry the claim `bot` and their own lifetime; tokens of players do not', async () => {
    const clock = manualClock();
    const tokens = createAccessTokenService({ secret: TEST_JWT_SECRET, ttlS: 900, now: clock.now });
    const bot = await tokens.issueBot('account-1', 60);
    expect(bot.expiresInS).toBe(60);
    expect(await tokens.verify(bot.token)).toEqual({
      accountId: 'account-1',
      expiresAtMs: Math.floor(clock.now() / 1000) * 1000 + 60_000,
      bot: true,
    });
    const player = await tokens.issue('account-1', 0);
    expect(await tokens.verify(player.token)).not.toHaveProperty('bot');
    clock.advance(70_000);
    expect(await tokens.verify(bot.token)).toBeNull();
    expect(await tokens.verify(player.token)).not.toBeNull();
  });
});

describe('a bot account and the public API', () => {
  it('login answers like an unknown e-mail, also with the right password', async () => {
    const { harness, baseUrl } = await start();
    const bot = await botWithPassword(harness);
    const login = await request(baseUrl, 'POST', API_ROUTES.login, {
      body: { email: bot.email, password: bot.password },
    });
    const unknown = await request(baseUrl, 'POST', API_ROUTES.login, {
      body: { email: testEmail(), password: bot.password },
    });
    expect(login.status).toBe(401);
    expect(login.body).toEqual(unknown.body);
    expect(harness.sessions.all()).toEqual([]);
  });

  it('refresh ends a session that belongs to a bot', async () => {
    const { harness, baseUrl } = await start();
    const bot = await botWithPassword(harness);
    const refreshToken = 'r'.repeat(43);
    await harness.sessions.insert({
      tokenHash: hashRefreshToken(refreshToken),
      accountId: bot.id,
      familyId: 'family-1',
      expiresAt: new Date(harness.clock.now() + 3_600_000),
      credentialsEpoch: 0,
    });
    const response = await request(baseUrl, 'POST', API_ROUTES.refresh, {
      headers: { cookie: `ronnage_rt=${refreshToken}`, 'x-ronnage-csrf': '1' },
    });
    expect(response.status).toBe(401);
    expect(harness.sessions.all()[0]?.revokedAt).not.toBeNull();
  });

  it('password reset sends nothing', async () => {
    const { harness, baseUrl } = await start();
    const bot = await botWithPassword(harness);
    const response = await request(baseUrl, 'POST', API_ROUTES.passwordResetRequest, {
      body: { email: bot.email },
    });
    expect(response.status).toBe(204);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(harness.mailer.sent).toEqual([]);
  });

  it('the token of a bot is 401 on every route that takes a token', async () => {
    const { harness, baseUrl } = await start();
    const bot = await botWithPassword(harness);
    const { token } = await harness.deps.tokens.issueBot(bot.id, 60);
    const routes: Array<[string, string]> = [
      ['GET', API_ROUTES.me],
      ['POST', API_ROUTES.resendVerification],
      ['GET', API_ROUTES.characters],
      ['POST', API_ROUTES.characters],
      ['DELETE', API_ROUTES.character.replace(':characterId', bot.id)],
      ['POST', API_ROUTES.bugReport],
      ['GET', API_ROUTES.accountSettings],
      ['PUT', API_ROUTES.accountSettings],
      ['GET', API_ROUTES.hallOfFame],
    ];
    for (const [method, path] of routes) {
      const response = await request(baseUrl, method, path, {
        headers: { authorization: `Bearer ${token}` },
        ...(method === 'GET' ? {} : { body: {} }),
      });
      expect([method, path, response.status]).toEqual([method, path, 401]);
    }
  });

  it('nothing verifies against the stored password of a bot', async () => {
    const { verifyPassword } = await import('../src/auth/password');
    for (const password of ['!', '', testPassword()]) {
      expect(await verifyPassword(BOT_PASSWORD_HASH, password)).toBe(false);
    }
  });
});
