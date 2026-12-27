/**
 * M4.1 HTTP routes of the e-mail verification (docs/milestones/M4.1.md §5.2, §13.1): register and
 * login sends, `me`, `verify-email`, `resend-verification` and the character gate, on in-memory
 * repositories with a manual clock and the recording mailer. Generated addresses and passwords;
 * tokens are never printed.
 */
import { randomUUID } from 'node:crypto';
import {
  API_ROUTES,
  CharacterListResponseSchema,
  httpErrorBody,
  MeResponseSchema,
  MetaResponseSchema,
  RegisterResponseSchema,
  SessionResponseSchema,
} from '@ronnage/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { generateVerificationToken } from '../src/auth/email-verification';
import type { ApiDeps } from '../src/http/types';
import {
  type ApiHarness,
  counterValue,
  createApiHarness,
  fakePasswordHasher,
  refreshCookieValue,
  request,
  type RequestOptions,
  type RunningApi,
  startApiServer,
  testEmail,
  testPassword,
} from './support-http';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

interface Running {
  harness: ApiHarness;
  api: RunningApi;
  call(method: string, path: string, options?: RequestOptions): ReturnType<typeof request>;
}

const running: RunningApi[] = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((api) => api.close()));
});

async function start(
  overrides: Parameters<typeof createApiHarness>[0] = {},
  patch: (deps: ApiDeps) => ApiDeps = (deps) => deps,
): Promise<Running> {
  const harness = createApiHarness({
    passwords: fakePasswordHasher(),
    emailVerification: { required: true },
    ...overrides,
  });
  const api = await startApiServer(patch(harness.deps));
  running.push(api);
  return {
    harness,
    api,
    call: (method, path, options = {}) =>
      request(api.baseUrl, method, path, { ip: '198.51.100.20', ...options }),
  };
}

/** Token of the newest recorded verification e-mail to `email` (null when none). */
function latestToken(harness: ApiHarness, email?: string): string | null {
  const messages = harness.mailer.sent.filter((m) => email === undefined || m.to === email);
  const message = messages.at(-1);
  return message
    ? new URLSearchParams(new URL(message.actionUrl).hash.slice(1)).get('token')
    : null;
}

async function register(env: Running) {
  const email = testEmail('verify');
  const password = testPassword();
  const response = await env.call('POST', API_ROUTES.register, { body: { email, password } });
  expect(response.status).toBe(201);
  return { email, password, account: RegisterResponseSchema.parse(response.body).account };
}

async function login(env: Running, email: string, password: string) {
  const response = await env.call('POST', API_ROUTES.login, { body: { email, password } });
  expect(response.status).toBe(200);
  return { session: SessionResponseSchema.parse(response.body), response };
}

async function registerAndLogin(env: Running) {
  const registered = await register(env);
  const { session, response } = await login(env, registered.email, registered.password);
  return { ...registered, session, cookie: refreshCookieValue(response) ?? '' };
}

function verify(env: Running, token: string, options: RequestOptions = {}) {
  return env.call('POST', API_ROUTES.verifyEmail, { body: { token }, ...options });
}

describe('registration and login sends', () => {
  it('register answers 201 unverified and sends exactly one link', async () => {
    const env = await start();
    const { email, account } = await register(env);
    expect(account.emailVerified).toBe(false);
    expect(env.harness.mailer.sent).toHaveLength(1);
    expect(env.harness.mailer.sent[0]?.to).toBe(email);
    expect(latestToken(env.harness, email)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(
      await counterValue(env.harness.metrics, 'verificationSends', {
        trigger: 'register',
        result: 'sent',
      }),
    ).toBe(1);
  });

  it('login does not send while a live link exists', async () => {
    const env = await start();
    const { session } = await registerAndLogin(env);
    expect(session.account.emailVerified).toBe(false);
    expect(env.harness.mailer.sent).toHaveLength(1);
    expect(await counterValue(env.harness.metrics, 'verificationSends', { trigger: 'login' })).toBe(
      0,
    );
  });

  it('login sends a link to an account without one (pre-M4.1 account, expired link)', async () => {
    const env = await start();
    // An account created before M4.1: unverified, no token row.
    const email = testEmail('legacy');
    const password = testPassword();
    const created = await env.harness.accounts.create({ email, passwordHash: `fake$${password}` });
    expect(created.ok).toBe(true);
    await login(env, email, password);
    expect(env.harness.mailer.sent.map((m) => m.to)).toEqual([email]);
    expect(
      await counterValue(env.harness.metrics, 'verificationSends', {
        trigger: 'login',
        result: 'sent',
      }),
    ).toBe(1);

    // The link expires: the next login sends a new one.
    env.harness.clock.advance(DAY_MS);
    await login(env, email, password);
    expect(env.harness.mailer.sent).toHaveLength(2);
  });

  it('login skips a limited send silently', async () => {
    // Link TTL shorter than the cooldown: expired link, but the cooldown is still running.
    const env = await start({
      passwords: fakePasswordHasher(),
      emailVerification: { required: true, tokenTtlS: 30, resendCooldownS: 60 },
    });
    const { email, password } = await register(env);
    env.harness.clock.advance(31_000);
    const { session } = await login(env, email, password);
    expect(session.account.emailVerified).toBe(false);
    expect(env.harness.mailer.sent).toHaveLength(1);
    expect(
      await counterValue(env.harness.metrics, 'verificationSends', {
        trigger: 'login',
        result: 'cooldown',
      }),
    ).toBe(1);
  });

  it('refresh sends a link to a resumed session without one (pre-M4.1 account)', async () => {
    const env = await start();
    const email = testEmail('legacy-refresh');
    const password = testPassword();
    const created = await env.harness.accounts.create({ email, passwordHash: `fake$${password}` });
    expect(created.ok).toBe(true);
    const { response } = await login(env, email, password);
    expect(env.harness.mailer.sent).toHaveLength(1);
    let cookie = refreshCookieValue(response) ?? '';

    const refreshOnce = async () => {
      const refreshed = await env.call('POST', API_ROUTES.refresh, {
        refreshCookie: cookie,
        csrf: true,
      });
      expect(refreshed.status).toBe(200);
      expect(SessionResponseSchema.parse(refreshed.body).account.emailVerified).toBe(false);
      cookie = refreshCookieValue(refreshed) ?? '';
    };

    // A live link exists: a resumed session sends nothing more.
    await refreshOnce();
    expect(env.harness.mailer.sent).toHaveLength(1);
    expect(
      await counterValue(env.harness.metrics, 'verificationSends', { trigger: 'refresh' }),
    ).toBe(0);

    // The link expired while the session lived on (cookie still valid): refresh sends a new one.
    env.harness.clock.advance(DAY_MS);
    await refreshOnce();
    expect(env.harness.mailer.sent.map((m) => m.to)).toEqual([email, email]);
    expect(
      await counterValue(env.harness.metrics, 'verificationSends', {
        trigger: 'refresh',
        result: 'sent',
      }),
    ).toBe(1);
  });

  it('refresh never sends for a verified account', async () => {
    const env = await start();
    const { cookie } = await registerAndLogin(env);
    const token = latestToken(env.harness) ?? '';
    expect((await verify(env, token)).status).toBe(200);
    env.harness.clock.advance(DAY_MS);
    const refreshed = await env.call('POST', API_ROUTES.refresh, {
      refreshCookie: cookie,
      csrf: true,
    });
    expect(refreshed.status).toBe(200);
    expect(env.harness.mailer.sent).toHaveLength(1);
    expect(
      await counterValue(env.harness.metrics, 'verificationSends', { trigger: 'refresh' }),
    ).toBe(0);
  });

  it('a failed send never fails registration or login', async () => {
    const env = await start({}, (deps) => ({
      ...deps,
      emailVerifications: {
        issue: () => Promise.reject(new Error('db down')),
        consume: (hash, now) => deps.emailVerifications.consume(hash, now),
        hasActiveToken: () => Promise.reject(new Error('db down')),
      },
    }));
    const { email, password } = await register(env);
    await login(env, email, password);
    expect(env.harness.mailer.sent).toHaveLength(0);
    expect(
      await counterValue(env.harness.metrics, 'verificationSends', {
        trigger: 'register',
        result: 'error',
      }),
    ).toBe(1);
  });

  it('a failed delivery is counted and the 201 stays', async () => {
    const env = await start();
    env.harness.mailer.failWith(new Error('SMTP delivery failed (ECONNECTION)'));
    await register(env);
    await vitestIdle();
    expect(
      await counterValue(env.harness.metrics, 'mailsSent', {
        kind: 'verify_email',
        result: 'error',
      }),
    ).toBe(1);
  });
});

/** Lets background deliveries (already settled promises) run their handlers. */
async function vitestIdle(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
}

describe('character gate', () => {
  it('answers 403 email_not_verified on both character routes until verified', async () => {
    const env = await start();
    const { email, session } = await registerAndLogin(env);
    const bearer = session.accessToken;

    const list = await env.call('GET', API_ROUTES.characters, { bearer });
    expect(list.status).toBe(403);
    expect(list.body).toEqual(httpErrorBody('email_not_verified'));
    const create = await env.call('POST', API_ROUTES.characters, {
      bearer,
      body: { name: 'Overen', classId: 'class.warden' },
    });
    expect(create.status).toBe(403);
    expect(create.body).toEqual(httpErrorBody('email_not_verified'));
    expect(
      await counterValue(env.harness.metrics, 'charactersCreated', {
        result: 'email_not_verified',
      }),
    ).toBe(1);

    const token = latestToken(env.harness, email);
    expect((await verify(env, token ?? '')).status).toBe(200);

    // Same access token: the state is read from the DB, no new token needed.
    const after = await env.call('GET', API_ROUTES.characters, { bearer });
    expect(after.status).toBe(200);
    expect(CharacterListResponseSchema.parse(after.body).characters).toEqual([]);
    const created = await env.call('POST', API_ROUTES.characters, {
      bearer,
      body: { name: 'Overen', classId: 'class.warden' },
    });
    expect(created.status).toBe(201);
  });

  it('answers 401 for a token of an unknown account', async () => {
    const env = await start();
    const { token } = await env.harness.deps.tokens.issue(randomUUID(), 0);
    for (const [method, path] of [
      ['GET', API_ROUTES.characters],
      ['POST', API_ROUTES.characters],
      ['GET', API_ROUTES.me],
      ['POST', API_ROUTES.resendVerification],
    ] as const) {
      const response = await env.call(method, path, {
        bearer: token,
        ...(method === 'POST' && path === API_ROUTES.characters
          ? { body: { name: 'Nikdo', classId: 'class.warden' } }
          : {}),
      });
      expect(response.status, `${method} ${path}`).toBe(401);
      expect(response.body).toEqual(httpErrorBody('unauthorized'));
    }
  });

  it('answers 500 when the gate cannot read the account', async () => {
    const env = await start({}, (deps) => ({
      ...deps,
      accounts: { ...deps.accounts, findById: () => Promise.reject(new Error('db down')) },
    }));
    const { session } = await registerAndLogin(env);
    const list = await env.call('GET', API_ROUTES.characters, { bearer: session.accessToken });
    expect(list.status).toBe(500);
    expect(list.body).toEqual(httpErrorBody('server_error'));
  });
});

describe('POST /api/auth/verify-email', () => {
  it('verifies, then answers already_verified for the used link', async () => {
    const env = await start();
    const { email, cookie } = await registerAndLogin(env);
    const token = latestToken(env.harness, email) ?? '';

    const first = await verify(env, token);
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ status: 'verified' });
    expect(first.headers.get('cache-control')).toBe('no-store');
    const second = await verify(env, token);
    expect(second.status).toBe(200);
    expect(second.body).toEqual({ status: 'already_verified' });

    // Refresh reports the new state.
    const refresh = await env.call('POST', API_ROUTES.refresh, {
      refreshCookie: cookie,
      csrf: true,
    });
    expect(refresh.status).toBe(200);
    expect(SessionResponseSchema.parse(refresh.body).account.emailVerified).toBe(true);

    const metrics = env.harness.metrics;
    expect(await counterValue(metrics, 'emailVerifications', { result: 'verified' })).toBe(1);
    expect(await counterValue(metrics, 'emailVerifications', { result: 'already_verified' })).toBe(
      1,
    );
  });

  it('answers 410 for an expired link', async () => {
    const env = await start();
    const { email } = await register(env);
    env.harness.clock.advance(DAY_MS);
    const response = await verify(env, latestToken(env.harness, email) ?? '');
    expect(response.status).toBe(410);
    expect(response.body).toEqual(httpErrorBody('verification_token_expired'));
    expect(
      await counterValue(env.harness.metrics, 'emailVerifications', { result: 'expired' }),
    ).toBe(1);
  });

  it('answers 400 verification_token_invalid for malformed, unknown and superseded tokens', async () => {
    const env = await start();
    const { email, session } = await registerAndLogin(env);
    const old = latestToken(env.harness, email) ?? '';
    env.harness.clock.advance(MINUTE_MS);
    const resent = await env.call('POST', API_ROUTES.resendVerification, {
      bearer: session.accessToken,
    });
    expect(resent.status).toBe(204);

    for (const token of ['x', generateVerificationToken(), old]) {
      const response = await verify(env, token);
      expect(response.status).toBe(400);
      expect(response.body).toEqual(httpErrorBody('verification_token_invalid'));
    }
    expect(
      await counterValue(env.harness.metrics, 'emailVerifications', { result: 'invalid' }),
    ).toBe(3);
  });

  it('answers 400 invalid_request for a malformed body', async () => {
    const env = await start();
    for (const options of [
      { body: {} },
      { body: { token: generateVerificationToken(), extra: 1 } },
      { body: { token: 42 } },
      { rawBody: '{not json' },
      { body: { token: 'a'.repeat(5000) } },
    ] satisfies RequestOptions[]) {
      const response = await env.call('POST', API_ROUTES.verifyEmail, options);
      expect(response.status).toBe(400);
      expect(response.body).toEqual(httpErrorBody('invalid_request'));
    }
    expect(
      await counterValue(env.harness.metrics, 'emailVerifications', { result: 'invalid_request' }),
    ).toBe(5);
  });

  it('never verifies on GET', async () => {
    const env = await start();
    const { email } = await register(env);
    const token = latestToken(env.harness, email) ?? '';
    const response = await env.call('GET', `${API_ROUTES.verifyEmail}?token=${token}`);
    expect(response.status).toBe(404);
    expect(response.body).toEqual(httpErrorBody('not_found'));
    // The token still works through POST.
    expect((await verify(env, token)).body).toEqual({ status: 'verified' });
  });

  it('is rate limited per client IP', async () => {
    const env = await start({
      passwords: fakePasswordHasher(),
      emailVerification: { required: true },
      rateLimits: { verifyEmailPerIp: { max: 2, windowS: 600 } },
    });
    const ip = '198.51.100.77';
    expect((await verify(env, 'x', { ip })).status).toBe(400);
    expect((await verify(env, 'x', { ip })).status).toBe(400);
    const limited = await verify(env, 'x', { ip });
    expect(limited.status).toBe(429);
    expect(limited.body).toEqual(httpErrorBody('rate_limited', { retryAfterS: 600 }));
    expect(limited.headers.get('retry-after')).toBe('600');
    expect((await verify(env, 'x', { ip: '198.51.100.78' })).status).toBe(400);
    const metrics = env.harness.metrics;
    expect(await counterValue(metrics, 'httpRateLimited', { route: 'verify_email' })).toBe(1);
    expect(await counterValue(metrics, 'emailVerifications', { result: 'rate_limited' })).toBe(1);
  });
});

describe('POST /api/auth/resend-verification', () => {
  it('counts the registration send: 429 with retryAfterS, then 204 after the cooldown', async () => {
    const env = await start();
    const { email, session } = await registerAndLogin(env);
    const bearer = session.accessToken;
    const first = latestToken(env.harness, email);

    env.harness.clock.advance(20_000);
    const limited = await env.call('POST', API_ROUTES.resendVerification, { bearer });
    expect(limited.status).toBe(429);
    expect(limited.body).toEqual(httpErrorBody('rate_limited', { retryAfterS: 40 }));
    expect(limited.headers.get('retry-after')).toBe('40');
    expect(env.harness.mailer.sent).toHaveLength(1);

    env.harness.clock.advance(40_000);
    // The body is ignored (any or none).
    const ok = await env.call('POST', API_ROUTES.resendVerification, {
      bearer,
      rawBody: 'whatever',
    });
    expect(ok.status).toBe(204);
    expect(env.harness.mailer.sent).toHaveLength(2);
    const second = latestToken(env.harness, email);
    expect(second).not.toBe(first);
    expect((await verify(env, first ?? '')).status).toBe(400);
    expect((await verify(env, second ?? '')).body).toEqual({ status: 'verified' });

    const metrics = env.harness.metrics;
    expect(await counterValue(metrics, 'httpRateLimited', { route: 'resend_verification' })).toBe(
      1,
    );
    expect(
      await counterValue(metrics, 'verificationSends', { trigger: 'resend', result: 'cooldown' }),
    ).toBe(1);
    expect(
      await counterValue(metrics, 'verificationSends', { trigger: 'resend', result: 'sent' }),
    ).toBe(1);
  });

  it('allows at most EMAIL_RESEND_MAX_PER_DAY sends per account per day', async () => {
    const env = await start();
    const { session } = await registerAndLogin(env);
    const bearer = session.accessToken;
    for (let i = 0; i < 4; i += 1) {
      env.harness.clock.advance(MINUTE_MS);
      expect((await env.call('POST', API_ROUTES.resendVerification, { bearer })).status).toBe(204);
    }
    expect(env.harness.mailer.sent).toHaveLength(5);
    env.harness.clock.advance(MINUTE_MS);
    const limited = await env.call('POST', API_ROUTES.resendVerification, { bearer });
    expect(limited.status).toBe(429);
    const retryAfterS = Number(limited.headers.get('retry-after'));
    expect(retryAfterS).toBe(24 * 3600 - 5 * 60);
    expect(
      await counterValue(env.harness.metrics, 'verificationSends', {
        trigger: 'resend',
        result: 'daily_limit',
      }),
    ).toBe(1);
    // A daily rejection does not start a new cooldown: once the day is over it works again.
    // (A fresh access token without logging in: a login would auto-send itself.)
    env.harness.clock.advance(retryAfterS * 1000);
    const fresh = await env.harness.deps.tokens.issue(session.account.id, 0);
    expect(
      (await env.call('POST', API_ROUTES.resendVerification, { bearer: fresh.token })).status,
    ).toBe(204);
  });

  it('answers 204 without an e-mail for a verified account', async () => {
    const env = await start();
    const { email, session } = await registerAndLogin(env);
    await verify(env, latestToken(env.harness, email) ?? '');
    const response = await env.call('POST', API_ROUTES.resendVerification, {
      bearer: session.accessToken,
    });
    expect(response.status).toBe(204);
    expect(env.harness.mailer.sent).toHaveLength(1);
    expect(
      await counterValue(env.harness.metrics, 'verificationSends', {
        trigger: 'resend',
        result: 'already_verified',
      }),
    ).toBe(1);
  });

  it('requires an access token', async () => {
    const env = await start();
    const response = await env.call('POST', API_ROUTES.resendVerification);
    expect(response.status).toBe(401);
    expect(response.body).toEqual(httpErrorBody('unauthorized'));
  });
});

describe('GET /api/auth/me and meta', () => {
  it('reports the stored verification state', async () => {
    const env = await start();
    const { email, session } = await registerAndLogin(env);
    const before = await env.call('GET', API_ROUTES.me, { bearer: session.accessToken });
    expect(before.status).toBe(200);
    expect(MeResponseSchema.parse(before.body).account).toEqual({
      id: session.account.id,
      email,
      emailVerified: false,
    });
    await verify(env, latestToken(env.harness, email) ?? '');
    const after = await env.call('GET', API_ROUTES.me, { bearer: session.accessToken });
    expect(MeResponseSchema.parse(after.body).account.emailVerified).toBe(true);
    expect((await env.call('GET', API_ROUTES.me)).status).toBe(401);
  });

  it('exposes the verification settings in meta', async () => {
    const env = await start();
    const meta = MetaResponseSchema.parse((await env.call('GET', API_ROUTES.meta)).body);
    expect(meta.emailVerification).toEqual({
      required: true,
      resendCooldownS: 60,
      linkTtlS: 24 * 3600,
    });
  });
});

describe('EMAIL_VERIFICATION_REQUIRED=false', () => {
  it('keeps the pre-M4.1 behaviour: no e-mails, characters allowed', async () => {
    const env = await start({
      passwords: fakePasswordHasher(),
      emailVerification: { required: false },
    });
    const { session } = await registerAndLogin(env);
    const bearer = session.accessToken;
    expect(session.account.emailVerified).toBe(false);
    expect((await env.call('GET', API_ROUTES.characters, { bearer })).status).toBe(200);
    expect((await env.call('POST', API_ROUTES.resendVerification, { bearer })).status).toBe(204);
    expect(env.harness.mailer.sent).toHaveLength(0);
    expect(env.harness.emailVerifications.all()).toHaveLength(0);
    const meta = MetaResponseSchema.parse((await env.call('GET', API_ROUTES.meta)).body);
    expect(meta.emailVerification.required).toBe(false);
    expect(
      await counterValue(env.harness.metrics, 'verificationSends', { result: 'not_required' }),
    ).toBe(2);
  });
});
