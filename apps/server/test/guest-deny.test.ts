/**
 * G1 (ADR 0098, docs/milestones/G1.md): a guest is closed out of everything by itself. Every route that asks for a session answers him 403,
 * but for the few that say `guests: 'allow'`, and nothing is ever mailed to his placeholder address.
 */
import { randomUUID } from 'node:crypto';
import { API_ROUTES, httpErrorBody } from '@ronnage/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withCurrentCredentials } from '../src/auth/current-credentials';
import { createEmailVerificationGate } from '../src/auth/email-verification';
import { generateRefreshToken, hashRefreshToken } from '../src/auth/refresh';
import { accountView } from '../src/auth/service';
import { GUEST_PASSWORD_HASH, guestEmail } from '../src/guests/types';
import {
  type ApiHarness,
  createApiHarness,
  fakePasswordHasher,
  refreshCookieValue,
  request,
  type RunningApi,
  startApiServer,
  testPassword,
} from './support-http';

const running: RunningApi[] = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((api) => api.close()));
});

async function start() {
  const harness = createApiHarness({
    passwords: fakePasswordHasher(),
    emailVerification: { required: true },
  });
  const api = await startApiServer(harness.deps);
  running.push(api);
  const call = (method: string, path: string, options: object = {}) =>
    request(api.baseUrl, method, path, { ip: '198.51.100.41', ...options });
  return { harness, call };
}

async function newGuest(harness: ApiHarness) {
  const email = guestEmail(randomUUID());
  const created = await harness.accounts.create({ email, passwordHash: GUEST_PASSWORD_HASH });
  if (!created.ok) throw new Error(created.reason);
  const { id } = created.account;
  harness.accounts.setKind(id, 'guest');
  const key = generateRefreshToken();
  await harness.sessions.insert({
    tokenHash: hashRefreshToken(key),
    accountId: id,
    familyId: randomUUID(),
    expiresAt: new Date(harness.clock.now() + 3_600_000),
    credentialsEpoch: 0,
  });
  const { token: bearer } = await harness.deps.tokens.issue(id, 0);
  return { id, email, bearer, key };
}

const withId = (path: string) => path.replace(':characterId', randomUUID());
type Methods = readonly (readonly [method: string, body?: object])[];
/** Every route of the API that asks for a session; `null` = it asks for none. A new route has to say here what it is. */
const BEARER_ROUTES: Record<keyof typeof API_ROUTES, Methods | null> = {
  register: null,
  login: null,
  refresh: null,
  logout: null,
  meta: null,
  verifyEmail: null,
  passwordResetRequest: null,
  passwordResetConfirm: null,
  guest: null,
  characters: [['GET'], ['POST', { name: 'Bořivoj', classId: 'class.warden' }]],
  character: [['DELETE', { confirmName: 'Bořivoj' }]],
  characterName: [['POST', { name: 'Bořivoj' }]],
  me: [['GET']],
  resendVerification: [['POST']],
  bugReport: [['POST', { description: 'x' }]],
  accountSettings: [['GET'], ['PUT', { sections: [] }]],
  hallOfFame: [['GET']],
  guestAccount: [['POST', {}]],
};
const ALLOWED = new Set([
  `GET ${API_ROUTES.characters}`,
  `GET ${API_ROUTES.me}`,
  `POST ${API_ROUTES.resendVerification}`,
  `GET ${API_ROUTES.accountSettings}`,
  `PUT ${API_ROUTES.accountSettings}`,
  `POST ${API_ROUTES.guestAccount}`,
  // He reads the names (without an e-mail); he is never among them.
  `GET ${API_ROUTES.hallOfFame}`,
]);

describe('a guest and the API', () => {
  it('is refused everywhere but on the listed routes', async () => {
    const { harness, call } = await start();
    const { bearer } = await newGuest(harness);
    for (const [name, methods] of Object.entries(BEARER_ROUTES)) {
      const path = API_ROUTES[name as keyof typeof API_ROUTES];
      for (const [method, body] of methods ?? []) {
        const answer = await call(method, withId(path), { bearer, body });
        const route = `${method} ${path}`;
        expect([route, answer.status === 403]).toEqual([route, !ALLOWED.has(route)]);
        if (answer.status === 403) expect(answer.body).toEqual(httpErrorBody('guest_not_allowed'));
      }
    }
  });

  it('never sees the placeholder address and may have one character', async () => {
    const { harness, call } = await start();
    const { id, bearer } = await newGuest(harness);
    expect((await call('GET', API_ROUTES.me, { bearer })).body).toEqual({
      account: { id, email: '', emailVerified: false, guest: true },
    });
    expect((await call('GET', API_ROUTES.characters, { bearer })).body).toEqual({
      characters: [],
      maxCharacters: 1,
    });
  });

  it('is told apart by the row of the account, not by the token', async () => {
    const { harness } = await start();
    const { id, bearer } = await newGuest(harness);
    const tokens = withCurrentCredentials(harness.deps.tokens, harness.accounts);
    expect(await tokens.verify(bearer)).toMatchObject({ accountId: id, guest: true });
    harness.accounts.setKind(id, 'player');
    expect(await tokens.verify(bearer)).not.toHaveProperty('guest');
  });

  it('cannot sign in with a password nor reset one', async () => {
    const { harness, call } = await start();
    const { email } = await newGuest(harness);
    for (const password of [GUEST_PASSWORD_HASH, testPassword()]) {
      const answer = await call('POST', API_ROUTES.login, { body: { email, password } });
      expect(answer.status).toBe(401);
    }
    await call('POST', API_ROUTES.passwordResetRequest, { body: { email } });
    await vi.waitFor(async () => {
      const { values } = await harness.metrics.passwordResetRequests.get();
      expect(values.map(({ labels }) => labels.result)).toEqual(['unknown_account']);
    });
    expect(harness.mailer.sent).toEqual([]);
  });

  it('passes the e-mail gate, which has nothing to ask him', async () => {
    const { harness } = await start();
    const { id } = await newGuest(harness);
    expect(await createEmailVerificationGate(harness.accounts, true).status(id)).toBe('verified');
  });
});

describe('the key of a guest', () => {
  it('stays the same at every renewal, also after an answer that got lost, and nothing is mailed', async () => {
    const { harness, call } = await start();
    const { id, key } = await newGuest(harness);
    for (let i = 0; i < 3; i++) {
      harness.clock.advance(60_000); // long after the grace of a rotated token
      const answer = await call('POST', API_ROUTES.refresh, { refreshCookie: key, csrf: true });
      expect(answer.status).toBe(200);
      expect(refreshCookieValue(answer)).toBe(key);
      expect(answer.body).toMatchObject({ account: { id, email: '', guest: true } });
    }
    const rows = harness.sessions.all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.expiresAt.getTime()).toBe(harness.clock.now() + 30 * 24 * 3_600_000);
    expect(harness.mailer.sent).toEqual([]);
    expect(harness.emailVerifications.all()).toEqual([]);
  });

  it('rotates once he is a player; a second holder of the old one then ends the family', async () => {
    const { harness, call } = await start();
    const { id, key } = await newGuest(harness);
    harness.accounts.setKind(id, 'player');
    const renew = (refreshCookie: string) =>
      call('POST', API_ROUTES.refresh, { refreshCookie, csrf: true });
    const first = refreshCookieValue(await renew(key)) ?? '';
    expect(first).not.toBe(key);
    harness.clock.advance(60_000);
    expect((await renew(key)).status).toBe(401);
    expect((await renew(first)).status).toBe(401);
  });

  it('is worth nothing after a ban or signing out', async () => {
    const { harness, call } = await start();
    const { key } = await newGuest(harness);
    const options = { refreshCookie: key, csrf: true };
    expect((await call('POST', API_ROUTES.logout, options)).status).toBe(204);
    expect((await call('POST', API_ROUTES.refresh, options)).status).toBe(401);
    const banned = await newGuest(harness);
    harness.accounts.setBannedUntil(banned.id, new Date(harness.clock.now() + 60_000));
    const answer = await call('POST', API_ROUTES.refresh, {
      ...options,
      refreshCookie: banned.key,
    });
    expect(answer.body).toEqual(httpErrorBody('account_banned'));
  });
});

it('the view of a guest has no address whoever asks for it', () => {
  const at = new Date(0);
  const view = accountView({
    id: randomUUID(),
    email: guestEmail(randomUUID()),
    passwordHash: GUEST_PASSWORD_HASH,
    bannedUntil: null,
    createdAt: at,
    emailVerifiedAt: null,
    credentialsEpoch: 0,
    kind: 'guest',
  });
  expect(JSON.stringify(view)).not.toContain('@');
});
