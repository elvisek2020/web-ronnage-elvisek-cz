import {
  API_ROUTES,
  CharacterListResponseSchema,
  CreateCharacterResponseSchema,
  httpErrorBody,
  MetaResponseSchema,
  PROTOCOL_VERSION,
  RegisterResponseSchema,
  SessionResponseSchema,
} from '@ronnage/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashRefreshToken } from '../src/auth/refresh';
import type { MaintenanceMonitor, MaintenanceWindowView } from '../src/maintenance/types';
import {
  type ApiHarness,
  counterValue,
  createApiHarness,
  refreshCookieValue,
  request,
  type RequestOptions,
  type RunningApi,
  startApiServer,
  testEmail,
  testPassword,
} from './support-http';
import { TEST_ZONE } from './fixtures';

let harness: ApiHarness;
let api: RunningApi;
let ipCounter = 0;

beforeAll(async () => {
  harness = createApiHarness({
    rateLimits: {
      registerPerIp: { max: 3, windowS: 600 },
      loginPerIp: { max: 4, windowS: 60 },
      loginFailuresPerEmail: { max: 8, windowS: 900 },
      refreshPerIp: { max: 3, windowS: 60 },
      createCharacterPerAccount: { max: 12, windowS: 60 },
    },
  });
  api = await startApiServer(harness.deps);
});
afterAll(async () => {
  await api.close();
});

/** Between two logins from one address: keeps below `loginPerIp`, so only the failed attempts can refuse. */
const PAUSE_MS = 20_000;

/** Every test uses its own client IP so the per-IP limits do not leak between tests. */
function freshIp(): string {
  ipCounter += 1;
  return `198.51.100.${ipCounter}`;
}

function call(method: string, path: string, options: RequestOptions = {}) {
  return request(api.baseUrl, method, path, options);
}

async function registerAndLogin(ip = freshIp()) {
  const email = testEmail();
  const password = testPassword();
  const registered = await call('POST', API_ROUTES.register, { body: { email, password }, ip });
  expect(registered.status).toBe(201);
  const login = await call('POST', API_ROUTES.login, { body: { email, password }, ip });
  expect(login.status).toBe(200);
  const session = SessionResponseSchema.parse(login.body);
  const cookie = refreshCookieValue(login);
  if (!cookie) throw new Error('login did not set the refresh cookie');
  return { email, password, session, cookie, ip, response: login };
}

describe('API conventions', () => {
  it('answers unknown routes with 404 not_found and no-store', async () => {
    const response = await call('GET', '/api/nope');
    expect(response.status).toBe(404);
    expect(response.body).toEqual(httpErrorBody('not_found'));
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect((await call('GET', API_ROUTES.login)).status).toBe(404);
  });

  it('serves GET /api/meta publicly from content', async () => {
    const response = await call('GET', API_ROUTES.meta);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const meta = MetaResponseSchema.parse(response.body);
    expect(meta).toEqual({
      serverVersion: '20260101.0000',
      protocolVersion: PROTOCOL_VERSION,
      classes: [
        {
          id: 'class.rune_mage',
          nameKey: 'class.rune_mage.name',
          descriptionKey: 'class.rune_mage.description',
          color: '#3f6fb5',
          appearanceDefaults: {},
        },
        {
          id: 'class.warden',
          nameKey: 'class.warden.name',
          descriptionKey: 'class.warden.description',
          color: '#b5532f',
          appearanceDefaults: {},
        },
      ],
      character: {
        maxPerAccount: 1,
        nameMinLength: 3,
        nameMaxLength: 16,
        reservedNames: ['admin', 'spravce'],
      },
      emailVerification: { required: false, resendCooldownS: 60, linkTtlS: 86400 },
      appearance: {
        slots: [
          {
            id: 'body',
            kind: 'body',
            nameKey: 'ui.appearance.slot.body',
            options: [{ id: 'base', nameKey: 'appearance.body.base' }],
          },
        ],
      },
      passwordReset: { enabled: true, linkTtlS: 3600, resendCooldownS: 60 },
      maintenance: null,
    });
  });

  it('GET /api/meta carries the live maintenance window of the monitor (P1.2)', async () => {
    let window: MaintenanceWindowView | null = null;
    const nowSeen: number[] = [];
    // Minimal fake with the documented info() semantics (docs/milestones/P1.2.md §3.3).
    const monitor: MaintenanceMonitor = {
      start: () => Promise.resolve(),
      stop: () => {},
      pollNow: () => Promise.resolve(),
      current: () => window,
      isClosed: (nowMs) => window !== null && nowMs >= window.shutdownAtMs,
      info(nowMs) {
        nowSeen.push(nowMs);
        if (window === null) return null;
        return {
          shutdownAt: window.shutdownAtMs,
          remainingMs: Math.max(0, window.shutdownAtMs - nowMs),
          reason: window.reason,
          closed: nowMs >= window.shutdownAtMs,
        };
      },
      subscribe: () => () => {},
    };
    const local = createApiHarness();
    const server = await startApiServer({ ...local.deps, maintenance: monitor });
    try {
      const meta = async () => {
        const response = await request(server.baseUrl, 'GET', API_ROUTES.meta);
        expect(response.status).toBe(200);
        expect(response.headers.get('cache-control')).toBe('no-store');
        return MetaResponseSchema.parse(response.body).maintenance;
      };
      expect(await meta()).toBeNull();
      const shutdownAtMs = local.clock.now() + 10 * 60_000;
      window = { id: 'w1', shutdownAtMs, reason: 'update', announcedAtMs: local.clock.now() };
      expect(await meta()).toEqual({
        shutdownAt: shutdownAtMs,
        remainingMs: 600_000,
        reason: 'update',
        closed: false,
      });
      local.clock.advance(11 * 60_000);
      expect(await meta()).toEqual({
        shutdownAt: shutdownAtMs,
        remainingMs: 0,
        reason: 'update',
        closed: true,
      });
      // The route asks the monitor with the API clock (deps.now), not Date.now().
      expect(nowSeen.at(-1)).toBe(local.clock.now());
      window = null;
      expect(await meta()).toBeNull();
    } finally {
      await server.close();
    }
  });

  it('rejects malformed JSON, wrong shapes, unknown fields and oversized bodies', async () => {
    const bad = [
      { rawBody: '{"email":' },
      { rawBody: '"just a string"' },
      { rawBody: '[]' },
      { body: { email: 'a@b.test' } },
      { body: { email: testEmail(), password: testPassword(), admin: true } },
      { rawBody: JSON.stringify({ email: testEmail(), password: 'x'.repeat(20_000) }) },
      { rawBody: 'email=a', headers: { 'content-type': 'application/x-www-form-urlencoded' } },
    ] satisfies RequestOptions[];
    for (const options of bad) {
      const response = await call('POST', API_ROUTES.login, { ...options, ip: freshIp() });
      expect(response.status, JSON.stringify(options).slice(0, 80)).toBe(400);
      expect(response.body).toEqual(httpErrorBody('invalid_request'));
    }
  });

  it('sends no CORS headers and fails cross-origin preflights (same-origin only)', async () => {
    const origin = { origin: 'https://elsewhere.test' };
    const get = await call('GET', API_ROUTES.meta, { headers: origin });
    expect(get.status).toBe(200);
    const preflight = await call('OPTIONS', API_ROUTES.refresh, {
      headers: {
        ...origin,
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'x-ronnage-csrf',
      },
    });
    for (const response of [get, preflight]) {
      const cors = [...response.headers.keys()].filter((key) => key.startsWith('access-control-'));
      expect(cors).toEqual([]);
    }
  });

  it('serves /health next to the API', async () => {
    expect((await call('GET', '/health')).status).toBe(200);
  });
});

describe('POST /api/auth/register', () => {
  it('creates an account with a normalised e-mail and no session', async () => {
    const email = testEmail('Mixed.Case');
    const response = await call('POST', API_ROUTES.register, {
      body: { email: `  ${email.toUpperCase()} `, password: testPassword() },
      ip: freshIp(),
    });
    expect(response.status).toBe(201);
    const { account } = RegisterResponseSchema.parse(response.body);
    expect(account.email).toBe(email.toLowerCase());
    expect(response.cookies).toEqual([]);
    expect(JSON.stringify(response.body)).not.toContain('password');
  });

  it('enforces the e-mail and password policy', async () => {
    const cases = [
      [{ email: 'not-an-email', password: testPassword() }, httpErrorBody('email_invalid')],
      [{ email: testEmail(), password: 'short' }, httpErrorBody('password_too_short', { min: 10 })],
      [
        { email: testEmail(), password: 'p'.repeat(129) },
        httpErrorBody('password_too_long', { max: 128 }),
      ],
    ] as const;
    for (const [body, expected] of cases) {
      const response = await call('POST', API_ROUTES.register, { body, ip: freshIp() });
      expect(response.status).toBe(400);
      expect(response.body).toEqual(expected);
    }
  });

  it('answers 409 email_taken for a taken e-mail (case-insensitive)', async () => {
    const ip = freshIp();
    const email = testEmail();
    await call('POST', API_ROUTES.register, { body: { email, password: testPassword() }, ip });
    const again = await call('POST', API_ROUTES.register, {
      body: { email: email.toUpperCase(), password: testPassword() },
      ip,
    });
    expect(again.status).toBe(409);
    expect(again.body).toEqual(httpErrorBody('email_taken'));
  });

  it('rate-limits per IP with Retry-After', async () => {
    const ip = freshIp();
    for (let i = 0; i < 3; i++) {
      await call('POST', API_ROUTES.register, { body: { email: 'x', password: 'y' }, ip });
    }
    const limited = await call('POST', API_ROUTES.register, {
      body: { email: testEmail(), password: testPassword() },
      ip,
    });
    expect(limited.status).toBe(429);
    expect(limited.body).toEqual(httpErrorBody('rate_limited', { retryAfterS: 600 }));
    expect(limited.headers.get('retry-after')).toBe('600');
    expect(await counterValue(harness.metrics, 'httpRateLimited', { route: 'register' })).toBe(1);
  });
});

describe('POST /api/auth/login', () => {
  it('returns an access token and sets the refresh cookie with the right attributes', async () => {
    const { session, response, cookie } = await registerAndLogin();
    expect(session.expiresInS).toBe(900);
    expect(await harness.deps.tokens.verify(session.accessToken)).toMatchObject({
      accountId: session.account.id,
    });
    expect(response.cookies).toHaveLength(1);
    const setCookie = response.cookies[0] ?? '';
    expect(setCookie).toMatch(/^ronnage_rt=[A-Za-z0-9_-]{43};/);
    expect(setCookie).toContain('Max-Age=2592000');
    expect(setCookie).toContain('Path=/api/auth');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');
    expect(setCookie).not.toContain('Secure');
    expect(JSON.stringify(response.body)).not.toContain(cookie);
    expect(await harness.sessions.findByHash(hashRefreshToken(cookie))).not.toBeNull();
  });

  it('marks the cookie Secure behind HTTPS (X-Forwarded-Proto) in auto mode', async () => {
    const email = testEmail();
    const password = testPassword();
    const ip = freshIp();
    await call('POST', API_ROUTES.register, { body: { email, password }, ip });
    const login = await call('POST', API_ROUTES.login, {
      body: { email, password },
      ip,
      headers: { 'x-forwarded-proto': 'https, http' },
    });
    expect(login.cookies[0]).toContain('Secure');
  });

  it('returns identical bodies for an unknown e-mail and a wrong password', async () => {
    const ip = freshIp();
    const email = testEmail();
    await call('POST', API_ROUTES.register, { body: { email, password: testPassword() }, ip });
    const wrong = await call('POST', API_ROUTES.login, {
      body: { email, password: testPassword() },
      ip,
    });
    const unknown = await call('POST', API_ROUTES.login, {
      body: { email: testEmail(), password: testPassword() },
      ip,
    });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body).toEqual(httpErrorBody('invalid_credentials'));
    expect(unknown.body).toEqual(wrong.body);
    expect(wrong.cookies).toEqual([]);
  });

  it('accepts the e-mail in any case and with surrounding spaces', async () => {
    const ip = freshIp();
    const email = testEmail();
    const password = testPassword();
    await call('POST', API_ROUTES.register, { body: { email, password }, ip });
    const login = await call('POST', API_ROUTES.login, {
      body: { email: ` ${email.toUpperCase()}`, password },
      ip,
    });
    expect(login.status).toBe(200);
  });

  it('locks an e-mail after 5 failed logins from one address, even with the right password', async () => {
    const email = testEmail();
    const password = testPassword();
    const ip = freshIp();
    await call('POST', API_ROUTES.register, { body: { email, password }, ip });
    for (let i = 0; i < 5; i++) {
      const wrong = await call('POST', API_ROUTES.login, {
        body: { email, password: testPassword() },
        ip,
      });
      expect(wrong.status).toBe(401);
      harness.clock.advance(PAUSE_MS);
    }
    const locked = await call('POST', API_ROUTES.login, { body: { email, password }, ip });
    expect(locked.status).toBe(429);
    expect(locked.body).toMatchObject({ error: { code: 'rate_limited' } });
    harness.clock.advance(900_000);
    const ok = await call('POST', API_ROUTES.login, { body: { email, password }, ip });
    expect(ok.status).toBe(200);
  });

  it('a line with many IPv6 networks guesses as one address and does not lock the owner out', async () => {
    const email = testEmail();
    const password = testPassword();
    const owner = freshIp();
    await call('POST', API_ROUTES.register, { body: { email, password }, ip: owner });
    const answers: number[] = [];
    // More than the limit of the e-mail from everywhere (8 here).
    for (let network = 0; network < 10; network++) {
      const body = { email, password: testPassword() };
      const ip = `2001:db8:7:${network.toString(16)}::1`;
      answers.push((await call('POST', API_ROUTES.login, { body, ip })).status);
      harness.clock.advance(PAUSE_MS);
    }
    expect(answers).toEqual([401, 401, 401, 401, 401, 429, 429, 429, 429, 429]);
    const login = await call('POST', API_ROUTES.login, { body: { email, password }, ip: owner });
    expect(login.status).toBe(200);
  });

  it('somebody who guesses does not lock the owner out, and his coming does not free the one who guesses', async () => {
    const email = testEmail();
    const password = testPassword();
    const [owner, other] = [freshIp(), freshIp()];
    await call('POST', API_ROUTES.register, { body: { email, password }, ip: owner });
    const guess = async () => {
      harness.clock.advance(PAUSE_MS);
      const body = { email, password: testPassword() };
      return (await call('POST', API_ROUTES.login, { body, ip: other })).status;
    };
    for (let i = 0; i < 5; i++) expect(await guess()).toBe(401);
    expect(await guess()).toBe(429);
    const ok = await call('POST', API_ROUTES.login, { body: { email, password }, ip: owner });
    expect(ok.status).toBe(200);
    expect(await guess()).toBe(429);
  });

  it('an e-mail with an account and one without are refused after the same attempts with the same answer', async () => {
    const known = testEmail();
    await call('POST', API_ROUTES.register, {
      body: { email: known, password: testPassword() },
      ip: freshIp(),
    });
    const answersOf = async (email: string) => {
      const ip = freshIp();
      const answers = [];
      for (let i = 0; i < 7; i++) {
        const answer = await call('POST', API_ROUTES.login, {
          body: { email, password: testPassword() },
          ip,
        });
        answers.push([answer.status, answer.body, answer.headers.get('retry-after')]);
        harness.clock.advance(PAUSE_MS);
      }
      return answers;
    };
    expect(await answersOf(known)).toEqual(await answersOf(testEmail('nobody')));
  });

  it('counts parallel wrong logins from many addresses before verifying them (no bypass by bursts)', async () => {
    const email = testEmail();
    const password = testPassword();
    await call('POST', API_ROUTES.register, { body: { email, password }, ip: freshIp() });
    const burst = await Promise.all(
      Array.from({ length: 12 }, () =>
        call('POST', API_ROUTES.login, {
          body: { email, password: testPassword() },
          ip: freshIp(),
        }),
      ),
    );
    const statuses = burst.map((response) => response.status).sort();
    expect(statuses).toEqual([...Array<number>(8).fill(401), ...Array<number>(4).fill(429)]);
    const locked = await call('POST', API_ROUTES.login, {
      body: { email, password },
      ip: freshIp(),
    });
    expect(locked.status).toBe(429);
    harness.clock.advance(900_000);
    const ok = await call('POST', API_ROUTES.login, { body: { email, password }, ip: freshIp() });
    expect(ok.status).toBe(200);
  });

  it('shares one per-IP bucket across an IPv6 /64', async () => {
    const prefix = `2001:db8:${(ipCounter += 1).toString(16)}:1`;
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      const response = await call('POST', API_ROUTES.login, {
        body: { email: testEmail(), password: testPassword() },
        ip: `${prefix}::${(i + 1).toString(16)}`,
      });
      statuses.push(response.status);
    }
    expect(statuses).toEqual([401, 401, 401, 401, 429]);
  });

  it('rate-limits per IP', async () => {
    const ip = freshIp();
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      const response = await call('POST', API_ROUTES.login, {
        body: { email: testEmail(), password: testPassword() },
        ip,
      });
      statuses.push(response.status);
    }
    expect(statuses).toEqual([401, 401, 401, 401, 429]);
  });

  it('answers 403 account_banned only after a correct password', async () => {
    const { email, password, session } = await registerAndLogin();
    harness.accounts.setBannedUntil(session.account.id, new Date(harness.clock.now() + 3_600_000));
    const wrong = await call('POST', API_ROUTES.login, {
      body: { email, password: testPassword() },
      ip: freshIp(),
    });
    expect(wrong.status).toBe(401);
    const banned = await call('POST', API_ROUTES.login, {
      body: { email, password },
      ip: freshIp(),
    });
    expect(banned.status).toBe(403);
    expect(banned.body).toEqual(httpErrorBody('account_banned'));
    expect(banned.cookies).toEqual([]);
  });
});

describe('POST /api/auth/refresh and /logout', () => {
  it('requires the CSRF header (checked first)', async () => {
    const { cookie } = await registerAndLogin();
    const refresh = await call('POST', API_ROUTES.refresh, { refreshCookie: cookie });
    expect(refresh.status).toBe(403);
    expect(refresh.body).toEqual(httpErrorBody('csrf_failed'));
    const logout = await call('POST', API_ROUTES.logout, { refreshCookie: cookie });
    expect(logout.status).toBe(403);
    expect(logout.body).toEqual(httpErrorBody('csrf_failed'));
  });

  it('rotates the cookie; the old one within grace is 409, after grace is reuse (family revoked)', async () => {
    const { cookie, ip } = await registerAndLogin();
    const first = await call('POST', API_ROUTES.refresh, { refreshCookie: cookie, csrf: true, ip });
    expect(first.status).toBe(200);
    SessionResponseSchema.parse(first.body);
    const rotated = refreshCookieValue(first);
    expect(rotated).toBeDefined();
    expect(rotated).not.toBe(cookie);

    const conflict = await call('POST', API_ROUTES.refresh, {
      refreshCookie: cookie,
      csrf: true,
      ip,
    });
    expect(conflict.status).toBe(409);
    expect(conflict.body).toEqual(httpErrorBody('refresh_conflict'));
    expect(conflict.cookies).toEqual([]);

    harness.clock.advance(11_000);
    const reuse = await call('POST', API_ROUTES.refresh, { refreshCookie: cookie, csrf: true, ip });
    expect(reuse.status).toBe(401);
    expect(reuse.body).toEqual(httpErrorBody('session_expired'));
    expect(reuse.cookies[0]).toMatch(/^ronnage_rt=;.*Max-Age=0/);
    expect(await counterValue(harness.metrics, 'authRefreshes', { result: 'reuse' })).toBe(1);

    const revoked = await call('POST', API_ROUTES.refresh, {
      refreshCookie: rotated ?? '',
      csrf: true,
      ip: freshIp(),
    });
    expect(revoked.status).toBe(401);
  });

  it('answers 401 session_expired without a cookie and clears it', async () => {
    const response = await call('POST', API_ROUTES.refresh, { csrf: true, ip: freshIp() });
    expect(response.status).toBe(401);
    expect(response.body).toEqual(httpErrorBody('session_expired'));
    const cleared = response.cookies[0] ?? '';
    expect(cleared).toMatch(/^ronnage_rt=;/);
    expect(cleared).toContain('Max-Age=0');
    expect(cleared).toContain('Path=/api/auth');
    expect(cleared).toContain('HttpOnly');
    expect(cleared).toContain('SameSite=Strict');
  });

  it('rate-limits refresh per IP', async () => {
    const ip = freshIp();
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) {
      statuses.push((await call('POST', API_ROUTES.refresh, { csrf: true, ip })).status);
    }
    expect(statuses).toEqual([401, 401, 401, 429]);
  });

  it('logout revokes the session, clears the cookie and is idempotent', async () => {
    const { cookie, ip } = await registerAndLogin();
    const logout = await call('POST', API_ROUTES.logout, { refreshCookie: cookie, csrf: true });
    expect(logout.status).toBe(204);
    expect(logout.body).toBeUndefined();
    expect(logout.cookies[0]).toMatch(/^ronnage_rt=;.*Max-Age=0/);
    expect((await call('POST', API_ROUTES.logout, { csrf: true })).status).toBe(204);
    const refresh = await call('POST', API_ROUTES.refresh, {
      refreshCookie: cookie,
      csrf: true,
      ip,
    });
    expect(refresh.status).toBe(401);
  });
});

describe('/api/characters', () => {
  it('requires a valid bearer token', async () => {
    for (const bearer of [undefined, 'garbage', 'a.b.c']) {
      const list = await call('GET', API_ROUTES.characters, bearer ? { bearer } : {});
      expect(list.status).toBe(401);
      expect(list.body).toEqual(httpErrorBody('unauthorized'));
    }
    const create = await call('POST', API_ROUTES.characters, {
      body: { name: 'Bořivoj', classId: 'class.warden' },
      headers: { authorization: 'Basic abc' },
    });
    expect(create.status).toBe(401);
  });

  it('rejects an expired access token', async () => {
    const { session } = await registerAndLogin();
    harness.clock.advance(906_000);
    const list = await call('GET', API_ROUTES.characters, { bearer: session.accessToken });
    expect(list.status).toBe(401);
  });

  it('lists none, creates one at the zone spawn point, then enforces the limit', async () => {
    const { session } = await registerAndLogin();
    const bearer = session.accessToken;
    const empty = await call('GET', API_ROUTES.characters, { bearer });
    expect(empty.status).toBe(200);
    expect(CharacterListResponseSchema.parse(empty.body)).toEqual({
      characters: [],
      maxCharacters: 1,
    });

    const name = 'Vlčice';
    const created = await call('POST', API_ROUTES.characters, {
      body: { name: ` ${name.toLowerCase()} `, classId: 'class.rune_mage' },
      bearer,
    });
    expect(created.status).toBe(201);
    const { character } = CreateCharacterResponseSchema.parse(created.body);
    expect(character).toMatchObject({
      name,
      classId: 'class.rune_mage',
      level: 1,
      zoneId: TEST_ZONE.id,
    });
    const record = await harness.characters.findOwned(session.account.id, character.id);
    expect(record).toMatchObject({ x: 50, z: 50, hp: 80, mp: 110, version: 1 });

    const list = await call('GET', API_ROUTES.characters, { bearer });
    expect(CharacterListResponseSchema.parse(list.body).characters).toEqual([character]);

    const second = await call('POST', API_ROUTES.characters, {
      body: { name: 'Druhák', classId: 'class.warden' },
      bearer,
    });
    expect(second.status).toBe(409);
    expect(second.body).toEqual(httpErrorBody('character_limit_reached', { max: 1 }));
  });

  it('lists the level the zone room saved (M4)', async () => {
    const { session } = await registerAndLogin();
    const bearer = session.accessToken;
    const created = await call('POST', API_ROUTES.characters, {
      body: { name: 'Stoupal', classId: 'class.warden' },
      bearer,
    });
    expect(created.status).toBe(201);
    const { character } = CreateCharacterResponseSchema.parse(created.body);
    const record = await harness.characters.findOwned(session.account.id, character.id);
    if (!record) throw new Error('created character not found');
    const saved = await harness.characters.saveState({
      characterId: record.id,
      expectedVersion: record.version,
      zoneId: record.zoneId,
      x: record.x,
      z: record.z,
      heading: record.heading,
      hp: record.hp,
      mp: record.mp,
      level: 3,
      xp: 120,
      sp: 9,
      leftWorld: true,
    });
    expect(saved.ok).toBe(true);

    const list = await call('GET', API_ROUTES.characters, { bearer });
    expect(list.status).toBe(200);
    expect(CharacterListResponseSchema.parse(list.body).characters).toEqual([
      { ...character, level: 3, lastPlayedAt: expect.any(String) as string },
    ]);
  });

  it('validates class, name and uniqueness (case-insensitive)', async () => {
    const a = await registerAndLogin();
    const b = await registerAndLogin();
    const post = (bearer: string, body: unknown) =>
      call('POST', API_ROUTES.characters, { body, bearer });

    const cases: [unknown, number, unknown][] = [
      [{ name: 'Ludmila', classId: 'class.nope' }, 400, httpErrorBody('class_unknown')],
      [{ name: 'Ludmila', classId: 'constructor' }, 400, httpErrorBody('class_unknown')],
      [
        { name: 'Lu', classId: 'class.warden' },
        400,
        httpErrorBody('character_name_invalid', { min: 3, max: 16 }),
      ],
      [
        { name: 'Lud mila', classId: 'class.warden' },
        400,
        httpErrorBody('character_name_invalid', { min: 3, max: 16 }),
      ],
      [
        { name: 'Ludmila7', classId: 'class.warden' },
        400,
        httpErrorBody('character_name_invalid', { min: 3, max: 16 }),
      ],
      ...['Správce', 'SpravceHry', 'EIvisek'].map((name): [unknown, number, unknown] => [
        { name, classId: 'class.warden' },
        ...([400, httpErrorBody('character_name_reserved')] as const),
      ]),
      [{ name: 'Ludmila' }, 400, httpErrorBody('invalid_request')],
      [
        { name: 'Ludmila', classId: 'class.warden', level: 99 },
        400,
        httpErrorBody('invalid_request'),
      ],
    ];
    for (const [body, status, expected] of cases) {
      const response = await post(a.session.accessToken, body);
      expect(response.status, JSON.stringify(body)).toBe(status);
      expect(response.body).toEqual(expected);
    }

    const name = 'Bořek';
    expect((await post(a.session.accessToken, { name, classId: 'class.warden' })).status).toBe(201);
    const taken = await post(b.session.accessToken, {
      name: name.toUpperCase(),
      classId: 'class.warden',
    });
    expect(taken.status).toBe(409);
    expect(taken.body).toEqual(httpErrorBody('character_name_taken'));
  });

  it('rate-limits character creation per account', async () => {
    const { session } = await registerAndLogin();
    const statuses: number[] = [];
    for (let i = 0; i < 13; i++) {
      const response = await call('POST', API_ROUTES.characters, {
        body: { name: 'X', classId: 'class.warden' },
        bearer: session.accessToken,
      });
      statuses.push(response.status);
    }
    expect(statuses).toEqual([...Array<number>(12).fill(400), 429]);
    expect(
      await counterValue(harness.metrics, 'charactersCreated', { result: 'rate_limited' }),
    ).toBe(1);
  });
});
