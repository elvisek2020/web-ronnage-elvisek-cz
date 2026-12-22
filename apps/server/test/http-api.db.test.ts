/**
 * The HTTP API end to end on the Drizzle repositories (needs a disposable PostgreSQL:
 * `DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`).
 */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  API_ROUTES,
  CharacterListResponseSchema,
  characterPath,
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
import { RICH_DEFAULTS, withRichAppearance } from './fixtures';
import {
  createApiHarness,
  httpTestContent,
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
      // M4.3: a catalog with several slots, so the stored jsonb round trip is meaningful.
      content: withRichAppearance(httpTestContent()),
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
    expect(character.appearance).toEqual(RICH_DEFAULTS['class.warden']);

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

  it('M4.3: stores the chosen appearance as jsonb and rejects an invalid one', async () => {
    const call = (method: string, path: string, options = {}) =>
      request(api.baseUrl, method, path, { ip: '203.0.113.8', ...options });
    const email = testEmail('db-look');
    const password = testPassword();
    expect((await call('POST', API_ROUTES.register, { body: { email, password } })).status).toBe(
      201,
    );
    const login = await call('POST', API_ROUTES.login, { body: { email, password } });
    const { accessToken } = SessionResponseSchema.parse(login.body);
    const letters = [...randomBytes(8)].map((b) => String.fromCharCode(97 + (b % 26))).join('');

    const invalid = await call('POST', API_ROUTES.characters, {
      body: { name: `Vz${letters}`, classId: 'class.rune_mage', appearance: { hair: 'crest' } },
      bearer: accessToken,
    });
    expect(invalid.status).toBe(400);
    expect(invalid.body).toEqual(httpErrorBody('appearance_invalid', { slot: 'hair' }));

    const created = await call('POST', API_ROUTES.characters, {
      body: { name: `Vz${letters}`, classId: 'class.rune_mage', appearance: { body: 'sturdy' } },
      bearer: accessToken,
    });
    expect(created.status).toBe(201);
    const look = { body: 'sturdy', skin: 'tan', hair: 'long' };
    expect(CreateCharacterResponseSchema.parse(created.body).character.appearance).toEqual(look);
    const list = await call('GET', API_ROUTES.characters, { bearer: accessToken });
    expect(
      CharacterListResponseSchema.parse(list.body).characters.map((c) => c.appearance),
    ).toEqual([look]);
  });

  it('M4.11: DELETE frees the slot and the name (max 1 per account in this bundle)', async () => {
    const call = (method: string, path: string, options = {}) =>
      request(api.baseUrl, method, path, { ip: '203.0.113.9', ...options });
    const credentials = { email: testEmail('dbdel'), password: testPassword() };
    expect((await call('POST', API_ROUTES.register, { body: credentials })).status).toBe(201);
    const login = await call('POST', API_ROUTES.login, { body: credentials });
    const { accessToken: bearer } = SessionResponseSchema.parse(login.body);
    const letters = [...randomBytes(8)].map((b) => String.fromCharCode(97 + (b % 26))).join('');
    const name = `Ď${letters}`;
    const created = await call('POST', API_ROUTES.characters, {
      body: { name, classId: 'class.warden' },
      bearer,
    });
    const { character } = CreateCharacterResponseSchema.parse(created.body);

    const mismatch = await call('DELETE', characterPath(character.id), {
      body: { confirmName: name.toLowerCase() },
      bearer,
    });
    expect(mismatch.body).toEqual(httpErrorBody('character_confirm_mismatch'));
    const deleted = await call('DELETE', characterPath(character.id), {
      body: { confirmName: name },
      bearer,
    });
    expect(deleted.status).toBe(204);
    const list = await call('GET', API_ROUTES.characters, { bearer });
    expect(CharacterListResponseSchema.parse(list.body).characters).toEqual([]);

    const again = await call('POST', API_ROUTES.characters, {
      body: { name, classId: 'class.warden' },
      bearer,
    });
    expect(again.status).toBe(201);
    expect(CreateCharacterResponseSchema.parse(again.body).character.id).not.toBe(character.id);
    const gone = await call('DELETE', characterPath(character.id), {
      body: { confirmName: name },
      bearer,
    });
    expect(gone.body).toEqual(httpErrorBody('not_found'));
  });
});
