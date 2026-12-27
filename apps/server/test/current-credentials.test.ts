/**
 * Security review 2026-12-27, ucty-2 / spojeni-3 and ucty-7 / prava-2 (ADR 0018, addendum): what an access token is worth after a
 * password reset and after a ban, on every route of the API.
 */
import { randomUUID } from 'node:crypto';
import { API_ROUTES, httpErrorBody } from '@ronnage/protocol';
import { SignJWT } from 'jose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withCurrentCredentials } from '../src/auth/current-credentials';
import { PasswordChanges } from '../src/auth/password-changes';
import {
  ACCESS_TOKEN_AUDIENCE,
  ACCESS_TOKEN_ISSUER,
  createAccessTokenService,
} from '../src/auth/tokens';
import { createEmailVerificationGate } from '../src/auth/email-verification';
import { createMemoryAccountRepository } from '../src/persistence';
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

async function start(required = false) {
  const harness = createApiHarness({
    passwords: fakePasswordHasher(),
    emailVerification: { required },
  });
  const api = await startApiServer(harness.deps);
  running.push(api);
  const call = (method: string, path: string, options: object = {}) =>
    request(api.baseUrl, method, path, { ip: '198.51.100.40', ...options });
  return { harness, call };
}

async function newAccount(harness: ApiHarness) {
  const email = testEmail('token');
  const created = await harness.accounts.create({ email, passwordHash: 'fake$old' });
  if (!created.ok) throw new Error(created.reason);
  const { id, credentialsEpoch } = created.account;
  const { token: bearer } = await harness.deps.tokens.issue(id, credentialsEpoch);
  return { id, email, bearer };
}

const CHARACTER = API_ROUTES.character.replace(':characterId', randomUUID());
const SECTIONS = { sections: [] };
/** Everything that asks for a session. */
const ROUTES = [
  ['GET', API_ROUTES.characters, {}],
  ['POST', API_ROUTES.characters, { body: { name: 'Bořivoj', classId: 'class.warden' } }],
  ['DELETE', CHARACTER, { body: { confirmName: 'Bořivoj' } }],
  ['GET', API_ROUTES.accountSettings, {}],
  ['PUT', API_ROUTES.accountSettings, { body: SECTIONS }],
  ['GET', API_ROUTES.hallOfFame, {}],
  ['GET', API_ROUTES.me, {}],
  ['POST', API_ROUTES.resendVerification, {}],
  ['POST', API_ROUTES.bugReport, { body: { description: 'x' } }],
] as const;
const OPEN_TO_BANNED: readonly string[] = [
  API_ROUTES.me,
  API_ROUTES.resendVerification,
  API_ROUTES.bugReport,
];

describe('the access token after a password reset', () => {
  it('opens no route any more, one issued under the new password does', async () => {
    const { harness, call } = await start();
    const { id, email, bearer } = await newAccount(harness);
    expect((await call('GET', API_ROUTES.characters, { bearer })).status).toBe(200);

    await call('POST', API_ROUTES.passwordResetRequest, { body: { email } });
    await vi.waitFor(() => expect(harness.mailer.sent).toHaveLength(1));
    const token = new URL(harness.mailer.sent[0]!.actionUrl).hash.replace('#token=', '');
    const password = testPassword();
    const reset = { body: { token, password } };
    expect((await call('POST', API_ROUTES.passwordResetConfirm, reset)).status).toBe(204);

    for (const [method, path, options] of ROUTES) {
      const answer = await call(method, path, { ...options, bearer });
      expect([method, path, answer.status, answer.body]).toEqual([
        ...[method, path, 401],
        httpErrorBody('unauthorized'),
      ]);
    }
    expect(await harness.characters.listByAccount(id)).toHaveLength(0);
    const login = await call('POST', API_ROUTES.login, { body: { email, password } });
    const fresh = (login.body as { accessToken: string }).accessToken;
    expect((await call('GET', API_ROUTES.characters, { bearer: fresh })).status).toBe(200);
  });

  it('of a server from before the claim is good only for an account that never had a reset', async () => {
    const clock = manualClock();
    const accounts = createMemoryAccountRepository({ now: clock.now });
    const created = await accounts.create({ email: testEmail(), passwordHash: 'fake$old' });
    if (!created.ok) throw new Error(created.reason);
    const { id } = created.account;
    const nowS = Math.floor(clock.now() / 1000);
    const old = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(id)
      .setIssuer(ACCESS_TOKEN_ISSUER)
      .setAudience(ACCESS_TOKEN_AUDIENCE)
      .setIssuedAt(nowS)
      .setExpirationTime(nowS + 900)
      .sign(new TextEncoder().encode(TEST_JWT_SECRET));
    const tokens = withCurrentCredentials(
      createAccessTokenService({ secret: TEST_JWT_SECRET, ttlS: 900, now: clock.now }),
      accounts,
    );
    expect(await tokens.verify(old)).toMatchObject({ accountId: id });
    accounts.setPasswordHash(id, 'fake$new');
    expect(await tokens.verify(old)).toBeNull();
  });
});

describe('an account that was read while its password changed', () => {
  it('is read again, so the room never gets a connection from before the reset that looks like one from after it', async () => {
    const accounts = createMemoryAccountRepository();
    const created = await accounts.create({ email: testEmail(), passwordHash: 'fake$old' });
    if (!created.ok) throw new Error(created.reason);
    const { id } = created.account;
    const inner = createAccessTokenService({ secret: TEST_JWT_SECRET, ttlS: 900 });
    const changes = new PasswordChanges();
    let reads = 0;
    /** What happens while the next answer is on its way, once. */
    let duringRead: (() => void) | null = () => {
      accounts.setPasswordHash(id, 'fake$new');
      changes.tell(id);
    };
    const tokens = withCurrentCredentials(
      inner,
      {
        async findById(accountId) {
          reads += 1;
          const account = await accounts.findById(accountId);
          const happens = duringRead;
          duringRead = null;
          happens?.();
          return account;
        },
      },
      changes,
    );
    const { token } = await inner.issue(id, 0);
    expect(await tokens.verify(token)).toBeNull();
    expect(reads).toBe(2);
    // Somebody else's reset costs one more read and nothing else.
    const { token: fresh } = await inner.issue(id, 1);
    duringRead = () => changes.tell(randomUUID());
    expect(await tokens.verify(fresh)).toMatchObject({ accountId: id });
    expect(reads).toBe(4);
  });
});

describe('the access token of an account that was banned meanwhile', () => {
  it.each([true, false])(
    'gets 403 account_banned where it plays, e-mail verification required: %s',
    async (required) => {
      const { harness, call } = await start(required);
      const { id, bearer } = await newAccount(harness);
      harness.accounts.setEmailVerifiedAt(id, new Date(harness.clock.now()));
      harness.accounts.setBannedUntil(id, new Date(harness.clock.now() + 60_000));
      for (const [method, path, options] of ROUTES) {
        const answer = await call(method, path, { ...options, bearer });
        const banned = !OPEN_TO_BANNED.includes(path);
        expect([method, path, answer.status === 403]).toEqual([method, path, banned]);
        if (banned) expect(answer.body).toEqual(httpErrorBody('account_banned'));
      }
      expect(await harness.characters.listByAccount(id)).toHaveLength(0);
      harness.clock.advance(60_000);
      expect((await call('GET', API_ROUTES.characters, { bearer })).status).toBe(200);
    },
  );

  it('the e-mail gate, which `onAuth` asks too, still knows its three answers only', async () => {
    const clock = manualClock();
    const accounts = createMemoryAccountRepository({ now: clock.now });
    const created = await accounts.create({ email: testEmail(), passwordHash: 'x' });
    if (!created.ok) throw new Error(created.reason);
    const { id } = created.account;
    accounts.setBannedUntil(id, new Date(clock.now() + 60_000));
    const gate = createEmailVerificationGate(accounts, true);
    expect(await gate.status(id)).toBe('unverified');
    accounts.setEmailVerifiedAt(id, new Date(clock.now()));
    expect(await gate.status(id)).toBe('verified');
    expect(await gate.status(randomUUID())).toBe('unknown_account');
  });
});
