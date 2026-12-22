/**
 * P1.2 (docs/milestones/P1.2.md §5.5, §13.1): the HTTP steps of the newcomer funnel
 * (`ronnage_newcomer_funnel_total{step}`): registration → `account_created`, the first e-mail
 * confirmation → `email_verified` (a repeated click is `already_verified` and does not count),
 * character creation → `character_created` (since M4.9 only the account's first character, so the
 * step stays per account with up to 3 characters); failures never count. In-memory repositories,
 * generated addresses and passwords (never printed).
 */
import type { ContentBundle } from '@ronnage/content-schema';
import {
  API_ROUTES,
  characterPath,
  CreateCharacterResponseSchema,
  SessionResponseSchema,
} from '@ronnage/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type ApiHarness,
  counterValue,
  createApiHarness,
  fakePasswordHasher,
  httpTestContent,
  request,
  type RequestOptions,
  type RunningApi,
  startApiServer,
  testEmail,
  testPassword,
} from './support-http';

const running: RunningApi[] = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((api) => api.close()));
});

/** The HTTP test bundle with `balance.character.max_per_account` replaced (M4.9). */
function contentWithMax(max: number): ContentBundle {
  const content = httpTestContent();
  return {
    ...content,
    balance: {
      ...content.balance,
      character: { ...content.balance.character, max_per_account: max },
    },
  };
}

async function start(required: boolean, content?: ContentBundle) {
  const harness = createApiHarness({
    passwords: fakePasswordHasher(),
    emailVerification: { required },
    ...(content ? { content } : {}),
  });
  const api = await startApiServer(harness.deps);
  running.push(api);
  const call = (method: string, path: string, options: RequestOptions = {}) =>
    request(api.baseUrl, method, path, { ip: '198.51.100.40', ...options });
  return { harness, call };
}

const funnel = (harness: ApiHarness, step: string) =>
  counterValue(harness.metrics, 'newcomerFunnel', { step });

/** Token of the newest recorded verification e-mail (never printed). */
function latestToken(harness: ApiHarness): string {
  const message = harness.mailer.sent.at(-1);
  const token = message
    ? new URLSearchParams(new URL(message.actionUrl).hash.slice(1)).get('token')
    : null;
  if (!token) throw new Error('no verification e-mail recorded');
  return token;
}

describe('newcomer funnel over HTTP', () => {
  it('counts account_created once per successful registration, never a failure', async () => {
    const { harness, call } = await start(false);
    const email = testEmail('funnel');
    const password = testPassword();
    expect((await call('POST', API_ROUTES.register, { body: { email, password } })).status).toBe(
      201,
    );
    expect(await funnel(harness, 'account_created')).toBe(1);
    // Taken e-mail and an invalid body do not count.
    expect((await call('POST', API_ROUTES.register, { body: { email, password } })).status).toBe(
      409,
    );
    expect((await call('POST', API_ROUTES.register, { body: { email } })).status).toBe(400);
    expect(await funnel(harness, 'account_created')).toBe(1);
  });

  it('counts email_verified on the first confirmation only', async () => {
    const { harness, call } = await start(true);
    const body = { email: testEmail('funnel'), password: testPassword() };
    expect((await call('POST', API_ROUTES.register, { body })).status).toBe(201);
    const token = latestToken(harness);
    expect(
      (await call('POST', API_ROUTES.verifyEmail, { body: { token: 'x'.repeat(43) } })).status,
    ).toBe(400);
    expect(await funnel(harness, 'email_verified')).toBe(0);
    const first = await call('POST', API_ROUTES.verifyEmail, { body: { token } });
    expect(first.body).toEqual({ status: 'verified' });
    const again = await call('POST', API_ROUTES.verifyEmail, { body: { token } });
    expect(again.body).toEqual({ status: 'already_verified' });
    expect(await funnel(harness, 'email_verified')).toBe(1);
  });

  it('counts character_created for a created character, not for a refused one', async () => {
    const { harness, call } = await start(false);
    const credentials = { email: testEmail('funnel'), password: testPassword() };
    await call('POST', API_ROUTES.register, { body: credentials });
    const login = await call('POST', API_ROUTES.login, { body: credentials });
    const { accessToken } = SessionResponseSchema.parse(login.body);
    const create = (name: string) =>
      call('POST', API_ROUTES.characters, {
        bearer: accessToken,
        body: { name, classId: 'class.warden' },
      });
    expect((await create('Ab')).status).toBe(400); // too short
    expect(await funnel(harness, 'character_created')).toBe(0);
    expect((await create('Lumina')).status).toBe(201);
    expect(await funnel(harness, 'character_created')).toBe(1);
    // maxPerAccount is 1 in the HTTP test content: the second one is refused and not counted.
    expect((await create('Seraphe')).status).toBe(409);
    expect(await funnel(harness, 'character_created')).toBe(1);
  });

  it('counts character_created only for the first character of an account (M4.9)', async () => {
    const { harness, call } = await start(false, contentWithMax(3));
    const loginAs = async (tag: string) => {
      const credentials = { email: testEmail(tag), password: testPassword() };
      await call('POST', API_ROUTES.register, { body: credentials });
      const login = await call('POST', API_ROUTES.login, { body: credentials });
      return SessionResponseSchema.parse(login.body).accessToken;
    };
    const create = (bearer: string, name: string) =>
      call('POST', API_ROUTES.characters, { bearer, body: { name, classId: 'class.warden' } });
    const veteran = await loginAs('funnel-veteran');
    expect((await create(veteran, 'Lumina')).status).toBe(201);
    expect((await create(veteran, 'Seraphe')).status).toBe(201);
    expect((await create(veteran, 'Talvena')).status).toBe(201);
    expect(await funnel(harness, 'character_created')).toBe(1);
    const newcomer = await loginAs('funnel-newcomer');
    expect((await create(newcomer, 'Orvelin')).status).toBe(201);
    expect(await funnel(harness, 'character_created')).toBe(2);
    expect(await funnel(harness, 'account_created')).toBe(2);
  });

  it('never counts character_created again after deleting and re-creating (M4.11)', async () => {
    const { harness, call } = await start(false, contentWithMax(3));
    const credentials = { email: testEmail('funnel-delete'), password: testPassword() };
    await call('POST', API_ROUTES.register, { body: credentials });
    const login = await call('POST', API_ROUTES.login, { body: credentials });
    const bearer = SessionResponseSchema.parse(login.body).accessToken;
    const created = await call('POST', API_ROUTES.characters, {
      bearer,
      body: { name: 'Vendelin', classId: 'class.warden' },
    });
    expect(created.status).toBe(201);
    const { id } = CreateCharacterResponseSchema.parse(created.body).character;
    expect(await funnel(harness, 'character_created')).toBe(1);
    const deleted = await call('DELETE', characterPath(id), {
      bearer,
      body: { confirmName: 'Vendelin' },
    });
    expect(deleted.status).toBe(204);
    const again = await call('POST', API_ROUTES.characters, {
      bearer,
      body: { name: 'Vendelin', classId: 'class.warden' },
    });
    expect(again.status).toBe(201);
    expect(await funnel(harness, 'character_created')).toBe(1);
  });

  it('the HTTP routes never touch the room steps of the funnel', async () => {
    const { harness, call } = await start(false);
    await call('POST', API_ROUTES.register, {
      body: { email: testEmail('funnel'), password: testPassword() },
    });
    for (const step of ['first_kill', 'level_2', 'level_5']) {
      expect(await funnel(harness, step)).toBe(0);
    }
  });
});
