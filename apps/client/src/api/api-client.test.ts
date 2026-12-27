import {
  API_ROUTES,
  CSRF_HEADER,
  CSRF_HEADER_VALUE,
  characterPath,
  httpErrorBody,
} from '@ronnage/protocol';
import { describe, expect, it, vi } from 'vitest';
import { SERVER_UNAVAILABLE_KEY } from '../net/errors';
import {
  ApiClient,
  ApiError,
  INVALID_RESPONSE_CODE,
  NETWORK_ERROR_CODE,
  type FetchLike,
} from './api-client';

const ACCOUNT = {
  id: '0b8f7a7e-4c55-4d7c-9a51-2f3e4d5c6b7a',
  email: 'hrac@example.test',
  emailVerified: true,
};
const SESSION = { accessToken: 'jwt-1', expiresInS: 900, account: ACCOUNT };

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function client(...responses: Array<Response | Error>) {
  const fetch = vi.fn<FetchLike>(() => {
    const next = responses.shift();
    if (!next) throw new Error('no more responses');
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  });
  return { api: new ApiClient({ fetch }), fetch };
}

function headersOf(fetch: ReturnType<typeof client>['fetch'], call = 0): Record<string, string> {
  return fetch.mock.calls[call]?.[1].headers as Record<string, string>;
}

async function rejection(promise: Promise<unknown>): Promise<ApiError> {
  const error: unknown = await promise.then(
    () => {
      throw new Error('expected a rejection');
    },
    (failure: unknown) => failure,
  );
  expect(error).toBeInstanceOf(ApiError);
  return error as ApiError;
}

describe('ApiClient requests', () => {
  it('posts credentials as same-origin JSON without auth headers', async () => {
    const { api, fetch } = client(json(200, SESSION));
    await expect(api.login({ email: ACCOUNT.email, password: 'tajne-heslo-1' })).resolves.toEqual(
      SESSION,
    );
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe(API_ROUTES.login);
    expect(init).toMatchObject({ method: 'POST', credentials: 'same-origin', cache: 'no-store' });
    expect(JSON.parse(init?.body as string)).toEqual({
      email: ACCOUNT.email,
      password: 'tajne-heslo-1',
    });
    expect(headersOf(fetch)['Content-Type']).toBe('application/json');
    expect(headersOf(fetch)).not.toHaveProperty(CSRF_HEADER);
    expect(headersOf(fetch)).not.toHaveProperty('Authorization');
  });

  it('sends the anti-CSRF header on refresh and logout', async () => {
    const { api, fetch } = client(json(200, SESSION), new Response(null, { status: 204 }));
    await api.refresh();
    await expect(api.logout()).resolves.toBeUndefined();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([API_ROUTES.refresh, API_ROUTES.logout]);
    expect(headersOf(fetch, 0)[CSRF_HEADER]).toBe(CSRF_HEADER_VALUE);
    expect(headersOf(fetch, 1)[CSRF_HEADER]).toBe(CSRF_HEADER_VALUE);
  });

  it('sends the bearer token on character endpoints', async () => {
    const character = {
      id: '5d0e9a8b-1c2d-4e3f-8a9b-0c1d2e3f4a5b',
      name: 'Bořek',
      classId: 'class.warden',
      level: 1,
      zoneId: 'zone.greenhollow',
      appearance: { body: 'sturdy' },
    };
    const { api, fetch } = client(
      json(200, { characters: [character], maxCharacters: 1 }),
      json(201, { character }),
    );
    await expect(api.listCharacters('jwt-1')).resolves.toEqual({
      characters: [character],
      maxCharacters: 1,
    });
    await api.createCharacter('jwt-1', { name: 'Bořek', classId: 'class.warden' });
    expect(headersOf(fetch, 0).Authorization).toBe('Bearer jwt-1');
    expect(headersOf(fetch, 1).Authorization).toBe('Bearer jwt-1');
    expect(fetch.mock.calls[1]?.[1].method).toBe('POST');
  });

  it('deletes a character with DELETE, bearer token, confirm body and no CSRF header (M4.11)', async () => {
    const id = '5d0e9a8b-1c2d-4e3f-8a9b-0c1d2e3f4a5b';
    const { api, fetch } = client(new Response(null, { status: 204 }));
    await expect(api.deleteCharacter('jwt-1', id, 'Bořek')).resolves.toBeUndefined();
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe(`/api/characters/${id}`);
    expect(url).toBe(characterPath(id));
    expect(init).toMatchObject({
      method: 'DELETE',
      credentials: 'same-origin',
      cache: 'no-store',
    });
    expect(JSON.parse(init?.body as string)).toEqual({ confirmName: 'Bořek' });
    expect(headersOf(fetch).Authorization).toBe('Bearer jwt-1');
    expect(headersOf(fetch)['Content-Type']).toBe('application/json');
    expect(headersOf(fetch)).not.toHaveProperty(CSRF_HEADER);
  });

  it('encodes the character id in the delete path', async () => {
    const { api, fetch } = client(new Response(null, { status: 204 }));
    await api.deleteCharacter('jwt-1', 'a/b?c', 'X');
    expect(fetch.mock.calls[0]?.[0]).toBe('/api/characters/a%2Fb%3Fc');
  });

  it('maps the delete errors to ApiError (mismatch, not found, online, rate limit)', async () => {
    const id = '5d0e9a8b-1c2d-4e3f-8a9b-0c1d2e3f4a5b';
    const { api } = client(
      json(400, httpErrorBody('character_confirm_mismatch')),
      json(404, httpErrorBody('not_found')),
      json(409, httpErrorBody('character_online')),
      json(429, httpErrorBody('rate_limited', { retryAfterS: 42 }), { 'Retry-After': '42' }),
    );
    expect(await rejection(api.deleteCharacter('jwt-1', id, 'x'))).toMatchObject({
      status: 400,
      code: 'character_confirm_mismatch',
      i18nKey: 'error.character_confirm_mismatch',
    });
    expect(await rejection(api.deleteCharacter('jwt-1', id, 'Bořek'))).toMatchObject({
      status: 404,
      code: 'not_found',
    });
    expect(await rejection(api.deleteCharacter('jwt-1', id, 'Bořek'))).toMatchObject({
      status: 409,
      code: 'character_online',
      i18nKey: 'error.character_online',
    });
    expect(await rejection(api.deleteCharacter('jwt-1', id, 'Bořek'))).toMatchObject({
      status: 429,
      code: 'rate_limited',
      params: { retryAfterS: 42 },
    });
  });

  it('tolerates unknown fields in responses', async () => {
    const { api } = client(json(200, { ...SESSION, future: true }));
    await expect(api.refresh()).resolves.toMatchObject({ accessToken: 'jwt-1' });
  });
});

describe('ApiClient guests (G1)', () => {
  const guest = { id: ACCOUNT.id, email: '', emailVerified: false, guest: true };
  const character = {
    id: '5d0e9a8b-1c2d-4e3f-8a9b-0c1d2e3f4a5b',
    name: 'HostTichýRys',
    classId: 'class.warden',
    level: 1,
    zoneId: 'zone.greenhollow',
    appearance: {},
    nameGiven: true,
  };

  it('starts a guest like a login: with the header against foreign pages, without a token', async () => {
    const { api, fetch } = client(json(201, { ...SESSION, account: guest, character }));
    await expect(
      api.startGuest({ classId: 'class.warden', appearance: { hair: 'long' } }),
    ).resolves.toMatchObject({ account: guest, character });
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe('/api/guest');
    expect(init).toMatchObject({ method: 'POST', credentials: 'same-origin' });
    expect(JSON.parse(init?.body as string)).toEqual({
      classId: 'class.warden',
      appearance: { hair: 'long' },
    });
    expect(headersOf(fetch)[CSRF_HEADER]).toBe('1');
    expect(headersOf(fetch)).not.toHaveProperty('Authorization');
  });

  it('asks for an account and names the character with the token', async () => {
    const pending = { ...guest, pendingEmail: 'hrac@example.test' };
    const { api, fetch } = client(
      json(202, { account: pending }),
      json(200, { character: { ...character, name: 'Lada', nameGiven: undefined } }),
    );
    await expect(
      api.askForAccount('jwt-1', { email: 'hrac@example.test', password: 'dlouhe-heslo-1' }),
    ).resolves.toEqual({ account: pending });
    const named = await api.nameCharacter('jwt-1', character.id, 'Lada');
    expect(named.character).toMatchObject({ name: 'Lada' });
    expect(named.character.nameGiven).toBeUndefined();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      '/api/guest/account',
      `/api/characters/${character.id}/name`,
    ]);
    for (const [, init] of fetch.mock.calls)
      expect(init.headers).toMatchObject({ Authorization: 'Bearer jwt-1' });
  });
});

describe('ApiClient e-mail verification (M4.1)', () => {
  const TOKEN = 'A'.repeat(43);

  it('reads the current account with the bearer token', async () => {
    const unverified = { ...ACCOUNT, emailVerified: false };
    const { api, fetch } = client(json(200, { account: unverified }));
    await expect(api.me('jwt-1')).resolves.toEqual({ account: unverified });
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe(API_ROUTES.me);
    expect(init?.method).toBe('GET');
    expect(headersOf(fetch).Authorization).toBe('Bearer jwt-1');
  });

  it('posts the verify token without auth and without the CSRF header', async () => {
    const { api, fetch } = client(
      json(200, { status: 'verified' }),
      json(200, { status: 'already_verified' }),
    );
    await expect(api.verifyEmail(TOKEN)).resolves.toEqual({ status: 'verified' });
    await expect(api.verifyEmail(TOKEN)).resolves.toEqual({ status: 'already_verified' });
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe(API_ROUTES.verifyEmail);
    expect(init?.method).toBe('POST');
    expect(JSON.parse(init?.body as string)).toEqual({ token: TOKEN });
    expect(headersOf(fetch)).not.toHaveProperty('Authorization');
    expect(headersOf(fetch)).not.toHaveProperty(CSRF_HEADER);
  });

  it('maps a dead verify link to its error', async () => {
    const { api } = client(
      json(400, httpErrorBody('verification_token_invalid')),
      json(410, httpErrorBody('verification_token_expired')),
      json(200, { status: 'maybe' }),
    );
    await expect(rejection(api.verifyEmail(TOKEN))).resolves.toMatchObject({
      status: 400,
      code: 'verification_token_invalid',
      i18nKey: 'error.verification_token_invalid',
    });
    await expect(rejection(api.verifyEmail(TOKEN))).resolves.toMatchObject({
      status: 410,
      code: 'verification_token_expired',
      i18nKey: 'error.verification_token_expired',
    });
    await expect(rejection(api.verifyEmail(TOKEN))).resolves.toMatchObject({
      code: INVALID_RESPONSE_CODE,
    });
  });

  it('resends the link as a bodiless authenticated POST answered with 204', async () => {
    const { api, fetch } = client(
      new Response(null, { status: 204 }),
      json(429, httpErrorBody('rate_limited', { retryAfterS: 42 }), { 'Retry-After': '42' }),
    );
    await expect(api.resendVerification('jwt-1')).resolves.toBeUndefined();
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe(API_ROUTES.resendVerification);
    expect(init?.method).toBe('POST');
    expect(init?.body).toBeUndefined();
    expect(headersOf(fetch).Authorization).toBe('Bearer jwt-1');
    expect(headersOf(fetch)).not.toHaveProperty('Content-Type');
    await expect(rejection(api.resendVerification('jwt-1'))).resolves.toMatchObject({
      status: 429,
      params: { retryAfterS: 42 },
    });
  });

  it('maps a 403 email_not_verified on the character list', async () => {
    const { api } = client(json(403, httpErrorBody('email_not_verified')));
    await expect(rejection(api.listCharacters('jwt-1'))).resolves.toMatchObject({
      status: 403,
      code: 'email_not_verified',
      i18nKey: 'error.email_not_verified',
    });
  });
});

describe('ApiClient password reset (P1)', () => {
  const TOKEN = 'B'.repeat(43);

  it('requests a reset link without auth and without the CSRF header (204)', async () => {
    const { api, fetch } = client(new Response(null, { status: 204 }));
    await expect(api.requestPasswordReset('kdokoli@example.test')).resolves.toBeUndefined();
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe(API_ROUTES.passwordResetRequest);
    expect(init?.method).toBe('POST');
    expect(JSON.parse(init?.body as string)).toEqual({ email: 'kdokoli@example.test' });
    expect(headersOf(fetch)['Content-Type']).toBe('application/json');
    expect(headersOf(fetch)).not.toHaveProperty('Authorization');
    expect(headersOf(fetch)).not.toHaveProperty(CSRF_HEADER);
  });

  it('maps the per-IP limit of the request to a 429 ApiError', async () => {
    const { api } = client(
      json(429, httpErrorBody('rate_limited', { retryAfterS: 120 }), { 'Retry-After': '120' }),
    );
    await expect(rejection(api.requestPasswordReset('a@example.test'))).resolves.toMatchObject({
      status: 429,
      code: 'rate_limited',
      i18nKey: 'error.too_many_attempts',
    });
  });

  it('confirms the new password with the token (204, no auth headers)', async () => {
    const { api, fetch } = client(new Response(null, { status: 204 }));
    await expect(api.confirmPasswordReset(TOKEN, 'nove-heslo-123')).resolves.toBeUndefined();
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe(API_ROUTES.passwordResetConfirm);
    expect(init?.method).toBe('POST');
    expect(JSON.parse(init?.body as string)).toEqual({ token: TOKEN, password: 'nove-heslo-123' });
    expect(headersOf(fetch)).not.toHaveProperty('Authorization');
    expect(headersOf(fetch)).not.toHaveProperty(CSRF_HEADER);
  });

  it('maps invalid, expired and policy failures of the confirm', async () => {
    const { api } = client(
      json(400, httpErrorBody('reset_token_invalid')),
      json(410, httpErrorBody('reset_token_expired')),
      json(400, httpErrorBody('password_too_short', { min: 10 })),
    );
    await expect(rejection(api.confirmPasswordReset(TOKEN, 'x'.repeat(12)))).resolves.toMatchObject(
      { status: 400, code: 'reset_token_invalid', i18nKey: 'error.reset_token_invalid' },
    );
    await expect(rejection(api.confirmPasswordReset(TOKEN, 'x'.repeat(12)))).resolves.toMatchObject(
      { status: 410, code: 'reset_token_expired', i18nKey: 'error.reset_token_expired' },
    );
    await expect(rejection(api.confirmPasswordReset(TOKEN, 'x'))).resolves.toMatchObject({
      status: 400,
      code: 'password_too_short',
      params: { min: 10 },
    });
  });
});

describe('ApiClient bug report (P1)', () => {
  const ID = '3f2a9c1e-7b4d-4e8a-9c0f-1a2b3c4d5e6f';
  const REPORT = {
    description: 'Postava se zasekla u brodu.',
    category: 'controls' as const,
    context: {
      clientVersion: '20261221.1200',
      characterId: null,
      zoneId: null,
      position: null,
      errors: [],
    },
  };

  it('posts the report with the bearer token and parses the 201', async () => {
    const { api, fetch } = client(json(201, { id: ID }));
    await expect(api.submitBugReport('jwt-1', REPORT)).resolves.toEqual({ id: ID });
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe(API_ROUTES.bugReport);
    expect(init?.method).toBe('POST');
    expect(JSON.parse(init?.body as string)).toEqual(REPORT);
    expect(headersOf(fetch).Authorization).toBe('Bearer jwt-1');
    expect(headersOf(fetch)).not.toHaveProperty(CSRF_HEADER);
  });

  it('rejects a 201 without a uuid and maps 429 and 401', async () => {
    const { api } = client(
      json(201, { id: 'nope' }),
      json(429, httpErrorBody('rate_limited', { retryAfterS: 900 })),
      json(401, httpErrorBody('unauthorized')),
    );
    await expect(rejection(api.submitBugReport('jwt-1', REPORT))).resolves.toMatchObject({
      code: INVALID_RESPONSE_CODE,
    });
    await expect(rejection(api.submitBugReport('jwt-1', REPORT))).resolves.toMatchObject({
      status: 429,
    });
    await expect(rejection(api.submitBugReport('jwt-1', REPORT))).resolves.toMatchObject({
      status: 401,
      code: 'unauthorized',
    });
  });
});

describe('ApiClient errors', () => {
  it('maps an API error body to ApiError with i18n key and params', async () => {
    const { api } = client(
      json(400, httpErrorBody('password_too_short', { min: 10 })),
      json(401, httpErrorBody('invalid_credentials')),
    );
    const short = await rejection(api.register({ email: ACCOUNT.email, password: 'x' }));
    expect(short).toMatchObject({
      status: 400,
      code: 'password_too_short',
      i18nKey: 'error.password_too_short',
      params: { min: 10 },
    });
    const wrong = await rejection(api.login({ email: ACCOUNT.email, password: 'spatne-heslo' }));
    expect(wrong).toMatchObject({ status: 401, code: 'invalid_credentials' });
  });

  it('keeps the rate-limit params', async () => {
    const { api } = client(
      json(429, httpErrorBody('rate_limited', { retryAfterS: 30 }), { 'Retry-After': '30' }),
    );
    const error = await rejection(api.login({ email: ACCOUNT.email, password: 'x' }));
    expect(error).toMatchObject({
      status: 429,
      i18nKey: 'error.too_many_attempts',
      params: { retryAfterS: 30 },
    });
  });

  it('maps a network failure to server unavailable', async () => {
    const { api } = client(new TypeError('Failed to fetch'));
    const error = await rejection(api.meta());
    expect(error).toMatchObject({
      status: 0,
      code: NETWORK_ERROR_CODE,
      i18nKey: SERVER_UNAVAILABLE_KEY,
    });
  });

  it('maps a proxy error page (502/503/504) to server unavailable', async () => {
    const { api } = client(new Response('<html>Bad Gateway</html>', { status: 502 }));
    const error = await rejection(api.meta());
    expect(error).toMatchObject({ status: 502, i18nKey: SERVER_UNAVAILABLE_KEY });
  });

  it('maps other non-API failures and malformed success bodies to a server error', async () => {
    const { api } = client(
      new Response('oops', { status: 500 }),
      json(200, { accessToken: '' }),
      new Response('not json', { status: 200 }),
    );
    for (let i = 0; i < 3; i++) {
      const error = await rejection(api.refresh());
      expect(error).toMatchObject({ code: INVALID_RESPONSE_CODE, i18nKey: 'error.server_error' });
    }
  });
});
