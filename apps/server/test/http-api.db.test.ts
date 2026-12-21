/**
 * The HTTP API end to end on the Drizzle repositories (needs a disposable PostgreSQL:
 * `DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`).
 */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  API_ROUTES,
  CharacterListResponseSchema,
  CreateCharacterResponseSchema,
  httpErrorBody,
  SessionResponseSchema,
} from '@ronnage/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createAccountRepository,
  createCharacterRepository,
  createDatabase,
  createSessionRepository,
  type Database,
} from '../src/persistence';
import {
  createApiHarness,
  refreshCookieValue,
  request,
  type RunningApi,
  startApiServer,
  testEmail,
  testPassword,
} from './support-http';

const url = process.env.DATABASE_URL;
const migrations = fileURLToPath(new URL('../drizzle', import.meta.url));

describe.skipIf(!url)('HTTP API on PostgreSQL', () => {
  let database: Database;
  let api: RunningApi;

  beforeAll(async () => {
    database = createDatabase(url ?? '');
    await database.migrate(migrations);
    const harness = createApiHarness();
    // Real wall clock: the rows get database timestamps.
    api = await startApiServer({
      ...harness.deps,
      accounts: createAccountRepository(database.db),
      sessions: createSessionRepository(database.db),
      characters: createCharacterRepository(database.db),
      now: Date.now,
    });
  });
  afterAll(async () => {
    await api.close();
    await database.close();
  });

  it('register -> login -> refresh -> create character -> list -> logout', async () => {
    const call = (method: string, path: string, options = {}) =>
      request(api.baseUrl, method, path, { ip: '203.0.113.7', ...options });
    const email = testEmail('db');
    const password = testPassword();

    expect((await call('POST', API_ROUTES.register, { body: { email, password } })).status).toBe(
      201,
    );
    const duplicate = await call('POST', API_ROUTES.register, { body: { email, password } });
    expect(duplicate.body).toEqual(httpErrorBody('email_taken'));

    const login = await call('POST', API_ROUTES.login, { body: { email, password } });
    expect(login.status).toBe(200);
    const cookie = refreshCookieValue(login) ?? '';
    const refresh = await call('POST', API_ROUTES.refresh, { refreshCookie: cookie, csrf: true });
    expect(refresh.status).toBe(200);
    const { accessToken } = SessionResponseSchema.parse(refresh.body);
    const rotated = refreshCookieValue(refresh) ?? '';

    const letters = [...randomBytes(8)].map((b) => String.fromCharCode(97 + (b % 26))).join('');
    const name = `Ž${letters}`;
    const created = await call('POST', API_ROUTES.characters, {
      body: { name, classId: 'class.warden' },
      bearer: accessToken,
    });
    expect(created.status).toBe(201);
    const { character } = CreateCharacterResponseSchema.parse(created.body);
    expect(character.name).toBe(name);

    const list = await call('GET', API_ROUTES.characters, { bearer: accessToken });
    expect(CharacterListResponseSchema.parse(list.body).characters).toEqual([character]);
    const limit = await call('POST', API_ROUTES.characters, {
      body: { name: `${name}x`, classId: 'class.warden' },
      bearer: accessToken,
    });
    expect(limit.body).toEqual(httpErrorBody('character_limit_reached', { max: 1 }));

    expect(
      (await call('POST', API_ROUTES.logout, { refreshCookie: rotated, csrf: true })).status,
    ).toBe(204);
    const after = await call('POST', API_ROUTES.refresh, { refreshCookie: rotated, csrf: true });
    expect(after.status).toBe(401);
  });
});
