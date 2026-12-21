/**
 * P1 HTTP routes of the password reset (docs/milestones/P1.md §3.5, §13.1, ADR 0018) on in-memory
 * repositories with a manual clock and the recording mailer. Generated addresses and passwords;
 * tokens are never printed.
 */
import {
  API_ROUTES,
  httpErrorBody,
  MetaResponseSchema,
  RegisterResponseSchema,
  SessionResponseSchema,
} from '@ronnage/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { generatePasswordResetToken } from '../src/auth/password-reset';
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

const HOUR_MS = 3_600_000;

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
  const harness = createApiHarness({ passwords: fakePasswordHasher(), ...overrides });
  const api = await startApiServer(patch(harness.deps));
  running.push(api);
  return {
    harness,
    api,
    call: (method, path, options = {}) =>
      request(api.baseUrl, method, path, { ip: '198.51.100.30', ...options }),
  };
}

async function register(env: Running) {
  const email = testEmail('reset');
  const password = testPassword();
  const response = await env.call('POST', API_ROUTES.register, { body: { email, password } });
  expect(response.status).toBe(201);
  return { email, password, account: RegisterResponseSchema.parse(response.body).account };
}

const resetMails = (env: Running, email: string) =>
  env.harness.mailer.sent.filter((m) => m.kind === 'reset_password' && m.to === email);

/** Waits for the background work of the 204 request route, then returns the newest token. */
async function waitForToken(env: Running, email: string, count = 1): Promise<string> {
  await vi.waitFor(() => {
    expect(resetMails(env, email)).toHaveLength(count);
  });
  const message = resetMails(env, email).at(-1);
  const token = new URLSearchParams(new URL(message?.actionUrl ?? 'x:').hash.slice(1)).get('token');
  if (!token) throw new Error('no reset token');
  return token;
}

/** Resolves once every request answered so far has finished its background work. */
async function settle(env: Running, outcomes: number): Promise<void> {
  await vi.waitFor(async () => {
    const total = await counterValue(env.harness.metrics, 'passwordResetRequests');
    expect(total).toBeGreaterThanOrEqual(outcomes);
  });
}

describe('POST /api/auth/password-reset/request', () => {
  it('answers 204 for existing, unknown and malformed addresses; mails only the account', async () => {
    const env = await start();
    const { email } = await register(env);
    for (const candidate of [email, testEmail('unknown'), 'not-an-address', '']) {
      const response = await env.call('POST', API_ROUTES.passwordResetRequest, {
        body: { email: candidate },
      });
      expect(response.status).toBe(204);
      expect(response.body).toBeUndefined();
      expect(response.headers.get('cache-control')).toBe('no-store');
    }
    await settle(env, 4);
    expect(env.harness.mailer.sent.map((m) => m.to)).toEqual([email]);
    const metrics = env.harness.metrics;
    expect(await counterValue(metrics, 'passwordResetRequests', { result: 'sent' })).toBe(1);
    expect(
      await counterValue(metrics, 'passwordResetRequests', { result: 'unknown_account' }),
    ).toBe(1);
    expect(await counterValue(metrics, 'passwordResetRequests', { result: 'invalid_email' })).toBe(
      2,
    );
  });

  it('a second request within the cooldown still answers 204 and sends nothing', async () => {
    const env = await start();
    const { email } = await register(env);
    const ask = () => env.call('POST', API_ROUTES.passwordResetRequest, { body: { email } });
    expect((await ask()).status).toBe(204);
    await waitForToken(env, email);
    expect((await ask()).status).toBe(204);
    await settle(env, 2);
    expect(env.harness.mailer.sent).toHaveLength(1);
    env.harness.clock.advance(60_000);
    expect((await ask()).status).toBe(204);
    await waitForToken(env, email, 2);
  });

  it('answers 400 for a body of the wrong shape', async () => {
    const env = await start();
    const path = API_ROUTES.passwordResetRequest;
    for (const options of [
      { body: {} },
      { body: { email: 'a@example.test', extra: true } },
      { body: { email: 42 } },
      { body: { email: 'x'.repeat(1025) } },
      { rawBody: '{"email":' },
      { rawBody: 'email=a@example.test', headers: { 'content-type': 'text/plain' } },
    ]) {
      const response = await env.call('POST', path, options);
      expect(response.status).toBe(400);
      expect(response.body).toEqual(httpErrorBody('invalid_request'));
    }
    expect(
      await counterValue(env.harness.metrics, 'passwordResetRequests', {
        result: 'invalid_request',
      }),
    ).toBe(6);
  });

  it('limits per IP with 429 and Retry-After', async () => {
    const env = await start({
      rateLimits: { passwordResetRequestPerIp: { max: 2, windowS: 600 } },
    });
    const ask = (ip: string) =>
      env.call('POST', API_ROUTES.passwordResetRequest, {
        body: { email: testEmail('ip') },
        ip,
      });
    expect((await ask('203.0.113.1')).status).toBe(204);
    expect((await ask('203.0.113.1')).status).toBe(204);
    const limited = await ask('203.0.113.1');
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe('600');
    expect(limited.body).toEqual(httpErrorBody('rate_limited', { retryAfterS: 600 }));
    expect((await ask('203.0.113.2')).status).toBe(204);
    const metrics = env.harness.metrics;
    expect(
      await counterValue(metrics, 'httpRateLimited', { route: 'password_reset_request' }),
    ).toBe(1);
    expect(await counterValue(metrics, 'passwordResetRequests', { result: 'rate_limited' })).toBe(
      1,
    );
  });

  it('a background failure is logged and still answers 204', async () => {
    const env = await start({}, (deps) => ({
      ...deps,
      passwordResets: { ...deps.passwordResets, issue: () => Promise.reject(new Error('db down')) },
    }));
    const { email } = await register(env);
    const response = await env.call('POST', API_ROUTES.passwordResetRequest, { body: { email } });
    expect(response.status).toBe(204);
    await vi.waitFor(async () => {
      expect(
        await counterValue(env.harness.metrics, 'passwordResetRequests', { result: 'error' }),
      ).toBe(1);
    });
    expect(env.harness.mailer.sent).toHaveLength(0);
  });

  it('sends nothing when the reset is disabled (meta says so)', async () => {
    const env = await start({ passwordReset: { enabled: false } });
    const meta = MetaResponseSchema.parse((await env.call('GET', API_ROUTES.meta)).body);
    expect(meta.passwordReset).toEqual({ enabled: false, linkTtlS: 3600, resendCooldownS: 60 });
    const { email } = await register(env);
    const response = await env.call('POST', API_ROUTES.passwordResetRequest, { body: { email } });
    expect(response.status).toBe(204);
    await settle(env, 1);
    expect(env.harness.mailer.sent).toHaveLength(0);
  });

  it('GET falls through to 404', async () => {
    const env = await start();
    for (const path of [API_ROUTES.passwordResetRequest, API_ROUTES.passwordResetConfirm]) {
      const response = await env.call('GET', path);
      expect(response.status).toBe(404);
      expect(response.body).toEqual(httpErrorBody('not_found'));
    }
  });
});

describe('POST /api/auth/password-reset/confirm', () => {
  it('resets the password: old fails, new works, sessions revoked, e-mail verified', async () => {
    const env = await start({ emailVerification: { required: true } });
    const { email, password: oldPassword } = await register(env);
    const login = await env.call('POST', API_ROUTES.login, {
      body: { email, password: oldPassword },
    });
    expect(login.status).toBe(200);
    expect(SessionResponseSchema.parse(login.body).account.emailVerified).toBe(false);
    const cookie = refreshCookieValue(login) ?? '';
    expect(cookie).not.toBe('');

    expect(
      (await env.call('POST', API_ROUTES.passwordResetRequest, { body: { email } })).status,
    ).toBe(204);
    const token = await waitForToken(env, email);
    const newPassword = testPassword();
    const confirm = await env.call('POST', API_ROUTES.passwordResetConfirm, {
      body: { token, password: newPassword },
    });
    expect(confirm.status).toBe(204);
    expect(confirm.body).toBeUndefined();
    // The caller's cookie is not touched by the route.
    expect(confirm.cookies).toEqual([]);

    const refresh = await env.call('POST', API_ROUTES.refresh, {
      refreshCookie: cookie,
      csrf: true,
    });
    expect(refresh.status).toBe(401);
    expect((refresh.body as { error: { code: string } }).error.code).toBe('session_expired');

    const oldLogin = await env.call('POST', API_ROUTES.login, {
      body: { email, password: oldPassword },
    });
    expect(oldLogin.status).toBe(401);
    const newLogin = await env.call('POST', API_ROUTES.login, {
      body: { email, password: newPassword },
    });
    expect(newLogin.status).toBe(200);
    expect(SessionResponseSchema.parse(newLogin.body).account.emailVerified).toBe(true);

    const again = await env.call('POST', API_ROUTES.passwordResetConfirm, {
      body: { token, password: testPassword() },
    });
    expect(again.status).toBe(400);
    expect(again.body).toEqual(httpErrorBody('reset_token_invalid'));
    const metrics = env.harness.metrics;
    expect(await counterValue(metrics, 'passwordResets', { result: 'ok' })).toBe(1);
    expect(await counterValue(metrics, 'passwordResets', { result: 'invalid' })).toBe(1);
  });

  it('clears the failed-login counter of the account e-mail', async () => {
    const env = await start();
    const { email } = await register(env);
    // The default login failure limit is 5 per 15 min: use it up with wrong passwords.
    for (let i = 0; i < 5; i += 1) {
      const wrong = await env.call('POST', API_ROUTES.login, {
        body: { email, password: testPassword() },
      });
      expect(wrong.status).toBe(401);
    }
    const blocked = await env.call('POST', API_ROUTES.login, {
      body: { email, password: testPassword() },
    });
    expect(blocked.status).toBe(429);

    await env.call('POST', API_ROUTES.passwordResetRequest, { body: { email } });
    const token = await waitForToken(env, email);
    const password = testPassword();
    expect(
      (await env.call('POST', API_ROUTES.passwordResetConfirm, { body: { token, password } }))
        .status,
    ).toBe(204);
    const login = await env.call('POST', API_ROUTES.login, { body: { email, password } });
    expect(login.status).toBe(200);
  });

  it('answers 410 for an expired link and 400 for unknown or malformed tokens', async () => {
    const env = await start();
    const { email } = await register(env);
    await env.call('POST', API_ROUTES.passwordResetRequest, { body: { email } });
    const token = await waitForToken(env, email);
    env.harness.clock.advance(HOUR_MS);
    const expired = await env.call('POST', API_ROUTES.passwordResetConfirm, {
      body: { token, password: testPassword() },
    });
    expect(expired.status).toBe(410);
    expect(expired.body).toEqual(httpErrorBody('reset_token_expired'));

    for (const candidate of [generatePasswordResetToken(), 'short', `${token}x`]) {
      const response = await env.call('POST', API_ROUTES.passwordResetConfirm, {
        body: { token: candidate, password: testPassword() },
      });
      expect(response.status).toBe(400);
      expect(response.body).toEqual(httpErrorBody('reset_token_invalid'));
    }
    const metrics = env.harness.metrics;
    expect(await counterValue(metrics, 'passwordResets', { result: 'expired' })).toBe(1);
    expect(await counterValue(metrics, 'passwordResets', { result: 'invalid' })).toBe(3);
  });

  it('answers 400 with the policy for a bad new password and keeps the token usable', async () => {
    const env = await start();
    const { email } = await register(env);
    await env.call('POST', API_ROUTES.passwordResetRequest, { body: { email } });
    const token = await waitForToken(env, email);
    const short = await env.call('POST', API_ROUTES.passwordResetConfirm, {
      body: { token, password: 'x'.repeat(9) },
    });
    expect(short.status).toBe(400);
    expect(short.body).toEqual(httpErrorBody('password_too_short', { min: 10 }));
    const long = await env.call('POST', API_ROUTES.passwordResetConfirm, {
      body: { token, password: 'x'.repeat(129) },
    });
    expect(long.status).toBe(400);
    expect(long.body).toEqual(httpErrorBody('password_too_long', { max: 128 }));
    expect(
      await counterValue(env.harness.metrics, 'passwordResets', { result: 'password_invalid' }),
    ).toBe(2);
    const ok = await env.call('POST', API_ROUTES.passwordResetConfirm, {
      body: { token, password: testPassword() },
    });
    expect(ok.status).toBe(204);
  });

  it('answers 400 invalid_request for a body of the wrong shape', async () => {
    const env = await start();
    for (const options of [
      { body: { token: generatePasswordResetToken() } },
      { body: { token: generatePasswordResetToken(), password: testPassword(), email: 'x' } },
      { body: { token: 1, password: 2 } },
      { rawBody: '[' },
    ]) {
      const response = await env.call('POST', API_ROUTES.passwordResetConfirm, options);
      expect(response.status).toBe(400);
      expect(response.body).toEqual(httpErrorBody('invalid_request'));
    }
    expect(
      await counterValue(env.harness.metrics, 'passwordResets', { result: 'invalid_request' }),
    ).toBe(4);
  });

  it('limits per IP with 429 and Retry-After', async () => {
    const env = await start({
      rateLimits: { passwordResetConfirmPerIp: { max: 1, windowS: 600 } },
    });
    const body = { token: generatePasswordResetToken(), password: testPassword() };
    expect((await env.call('POST', API_ROUTES.passwordResetConfirm, { body })).status).toBe(400);
    const limited = await env.call('POST', API_ROUTES.passwordResetConfirm, { body });
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe('600');
    const metrics = env.harness.metrics;
    expect(
      await counterValue(metrics, 'httpRateLimited', { route: 'password_reset_confirm' }),
    ).toBe(1);
    expect(await counterValue(metrics, 'passwordResets', { result: 'rate_limited' })).toBe(1);
  });

  it('an unexpected failure answers 500 and counts error', async () => {
    const env = await start({}, (deps) => ({
      ...deps,
      passwordResets: { ...deps.passwordResets, peek: () => Promise.reject(new Error('db down')) },
    }));
    const response = await env.call('POST', API_ROUTES.passwordResetConfirm, {
      body: { token: generatePasswordResetToken(), password: testPassword() },
    });
    expect(response.status).toBe(500);
    expect(response.body).toEqual(httpErrorBody('server_error'));
    expect(await counterValue(env.harness.metrics, 'passwordResets', { result: 'error' })).toBe(1);
  });

  it('needs no CSRF header and no cookie', async () => {
    const env = await start();
    const { email } = await register(env);
    await env.call('POST', API_ROUTES.passwordResetRequest, { body: { email } });
    const token = await waitForToken(env, email);
    const response = await env.call('POST', API_ROUTES.passwordResetConfirm, {
      body: { token, password: testPassword() },
      csrf: false,
    });
    expect(response.status).toBe(204);
  });
});

describe('GET /api/meta passwordReset', () => {
  it('reports the reset settings', async () => {
    const env = await start({ passwordReset: { tokenTtlS: 1800, cooldownS: 30 } });
    const meta = MetaResponseSchema.parse((await env.call('GET', API_ROUTES.meta)).body);
    expect(meta.passwordReset).toEqual({ enabled: true, linkTtlS: 1800, resendCooldownS: 30 });
  });
});
