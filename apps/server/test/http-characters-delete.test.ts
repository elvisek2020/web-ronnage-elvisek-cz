/**
 * M4.11 `DELETE /api/characters/:characterId` (ADR 0042, docs/milestones/M4.11.md §7.1): 204 with
 * the exact typed name, 400 for a malformed body or a mismatching name (case and diacritics
 * matter), 404 for a non-UUID, unknown, foreign or already deleted id, 409 while the deletion gate's
 * zone source reports the character present, 403 for an unverified e-mail, 429 after 10 requests
 * per account (every request counts), metric labels; the name and the slot become free again.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import {
  API_ROUTES,
  CharacterListResponseSchema,
  characterPath,
  CreateCharacterResponseSchema,
  httpErrorBody,
  SessionResponseSchema,
} from '@ronnage/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CharacterDeletionGate } from '../src/characters/presence-gate';
import { counterValue } from './support-room';
import {
  type ApiHarness,
  createApiHarness,
  httpTestContent,
  request,
  type RequestOptions,
  type RunningApi,
  startApiServer,
  testEmail,
  testPassword,
} from './support-http';

const MAX = 3;
const DELETE_LIMIT = 10;

function threeCharacterContent(): ContentBundle {
  const content = httpTestContent();
  return {
    ...content,
    balance: {
      ...content.balance,
      character: { ...content.balance.character, max_per_account: MAX },
    },
  };
}

let harness: ApiHarness;
let api: RunningApi;
const gate = new CharacterDeletionGate();
const present = new Set<string>();
let ipCounter = 0;

beforeAll(async () => {
  harness = createApiHarness({
    content: threeCharacterContent(),
    rateLimits: {
      createCharacterPerAccount: { max: 100, windowS: 60 },
      deleteCharacterPerAccount: { max: DELETE_LIMIT, windowS: 600 },
    },
  });
  api = await startApiServer(harness.deps, { characterGate: gate });
  // The room attached itself (`registry.room`, null until the first join); the tests replace the
  // source with a fake presence set.
  gate.attach(() => ({ isCharacterPresent: (id) => present.has(id), enteredAtMs: () => null }));
});
afterAll(async () => {
  await api.close();
});

function call(method: string, path: string, options: RequestOptions = {}) {
  return request(api.baseUrl, method, path, options);
}

async function login(base = api.baseUrl): Promise<string> {
  ipCounter += 1;
  const ip = `198.51.100.${ipCounter}`;
  const email = testEmail('delete');
  const password = testPassword();
  const registered = await request(base, 'POST', API_ROUTES.register, {
    body: { email, password },
    ip,
  });
  expect(registered.status).toBe(201);
  const response = await request(base, 'POST', API_ROUTES.login, { body: { email, password }, ip });
  expect(response.status).toBe(200);
  return SessionResponseSchema.parse(response.body).accessToken;
}

let nameCounter = 0;
/** Unique letters-only names (the memory repository's live name index is global). */
function nextName(prefix = 'Smaz'): string {
  nameCounter += 1;
  return `${prefix}${String.fromCharCode(97 + (nameCounter % 26), 97 + Math.floor(nameCounter / 26))}`;
}

async function create(bearer: string, name = nextName()) {
  harness.clock.advance(1000);
  const response = await call('POST', API_ROUTES.characters, {
    body: { name, classId: 'class.warden' },
    bearer,
  });
  expect(response.status).toBe(201);
  return CreateCharacterResponseSchema.parse(response.body).character;
}

const remove = (bearer: string | undefined, id: string, body: unknown) =>
  call('DELETE', characterPath(id), { ...(bearer ? { bearer } : {}), body });

async function list(bearer: string) {
  return CharacterListResponseSchema.parse(
    (await call('GET', API_ROUTES.characters, { bearer })).body,
  );
}

const deletedCount = (result: string) =>
  counterValue(harness.metrics.charactersDeleted, { result });

describe('DELETE /api/characters/:characterId (M4.11)', () => {
  it('deletes with the exact name: 204, gone from the list, name and slot free again', async () => {
    const bearer = await login();
    const a = await create(bearer);
    const b = await create(bearer);
    const c = await create(bearer);
    const okBefore = await deletedCount('ok');

    const response = await remove(bearer, a.id, { confirmName: a.name });
    expect(response.status).toBe(204);
    expect(response.body).toBeUndefined();
    expect(await deletedCount('ok')).toBe(okBefore + 1);
    expect(gate.isDeletedSince(a.id, 0)).toBe(true);

    const after = await list(bearer);
    expect(after.maxCharacters).toBe(MAX);
    expect(after.characters.map((x) => x.id)).toEqual([b.id, c.id]);

    // Name reuse and the third live slot.
    const again = await create(bearer, a.name);
    expect(again.id).not.toBe(a.id);
    const fourth = await call('POST', API_ROUTES.characters, {
      body: { name: nextName(), classId: 'class.warden' },
      bearer,
    });
    expect(fourth.status).toBe(409);
    expect(fourth.body).toEqual(httpErrorBody('character_limit_reached', { max: MAX }));

    // Already deleted → 404.
    const twice = await remove(bearer, a.id, { confirmName: a.name });
    expect(twice.status).toBe(404);
    expect(twice.body).toEqual(httpErrorBody('not_found'));
  });

  it('400 for a mismatching name (case, diacritics, garbage) and a malformed body', async () => {
    const bearer = await login();
    const character = await create(bearer, nextName('Řeka'));
    const mismatchBefore = await deletedCount('confirm_mismatch');
    for (const confirmName of [
      character.name.toLowerCase(),
      character.name.toUpperCase(),
      character.name.replace('Ř', 'R'),
      'x',
    ]) {
      const response = await remove(bearer, character.id, { confirmName });
      expect(response.status).toBe(400);
      expect(response.body).toEqual(httpErrorBody('character_confirm_mismatch'));
    }
    expect(await deletedCount('confirm_mismatch')).toBe(mismatchBefore + 4);

    const invalidBefore = await deletedCount('invalid_request');
    for (const body of [{}, { confirmName: 1 }, { confirmName: character.name, extra: true }]) {
      const response = await remove(bearer, character.id, body);
      expect(response.status).toBe(400);
      expect(response.body).toEqual(httpErrorBody('invalid_request'));
    }
    const raw = await call('DELETE', characterPath(character.id), { bearer, rawBody: '{oops' });
    expect(raw.status).toBe(400);
    expect(raw.body).toEqual(httpErrorBody('invalid_request'));
    expect(await deletedCount('invalid_request')).toBe(invalidBefore + 4);

    expect((await list(bearer)).characters.map((x) => x.id)).toEqual([character.id]);
  });

  it('404 for a non-UUID, unknown or foreign id; 401 without a token', async () => {
    const owner = await login();
    const stranger = await login();
    const character = await create(owner);
    const notFoundBefore = await deletedCount('not_found');

    for (const [bearer, id] of [
      [stranger, character.id],
      [owner, '00000000-0000-4000-8000-000000000999'],
      [owner, 'not-a-uuid'],
    ] as const) {
      const response = await remove(bearer, id, { confirmName: character.name });
      expect(response.status).toBe(404);
      expect(response.body).toEqual(httpErrorBody('not_found'));
    }
    expect(await deletedCount('not_found')).toBe(notFoundBefore + 3);

    const anonymous = await remove(undefined, character.id, { confirmName: character.name });
    expect(anonymous.status).toBe(401);
    expect((await list(owner)).characters).toHaveLength(1);
    // GET on the item route is not mounted.
    expect((await call('GET', characterPath(character.id), { bearer: owner })).status).toBe(404);
  });

  it('409 character_online while the zone holds the character, 204 once it left', async () => {
    const bearer = await login();
    const character = await create(bearer);
    present.add(character.id);
    const onlineBefore = await deletedCount('online');
    const response = await remove(bearer, character.id, { confirmName: character.name });
    expect(response.status).toBe(409);
    expect(response.body).toEqual(httpErrorBody('character_online'));
    expect(await deletedCount('online')).toBe(onlineBefore + 1);
    expect(gate.isDeletedSince(character.id, 0)).toBe(false);

    present.delete(character.id);
    expect((await remove(bearer, character.id, { confirmName: character.name })).status).toBe(204);
  });

  it('429 after the per-account limit (wrong names count too), other accounts unaffected', async () => {
    const bearer = await login();
    const other = await login();
    const character = await create(bearer);
    const otherCharacter = await create(other);
    const limitedBefore = await deletedCount('rate_limited');
    for (let i = 0; i < DELETE_LIMIT; i++) {
      expect((await remove(bearer, character.id, { confirmName: 'x' })).status).toBe(400);
    }
    const limited = await remove(bearer, character.id, { confirmName: character.name });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((limited.body as { error: { code: string } }).error.code).toBe('rate_limited');
    expect(await deletedCount('rate_limited')).toBe(limitedBefore + 1);
    expect(
      await counterValue(harness.metrics.httpRateLimited, { route: 'characters_delete' }),
    ).toBeGreaterThan(0);

    const fine = await remove(other, otherCharacter.id, { confirmName: otherCharacter.name });
    expect(fine.status).toBe(204);
    harness.clock.advance(600_000);
    expect((await remove(bearer, character.id, { confirmName: character.name })).status).toBe(204);
  });
});

describe('DELETE /api/characters/:characterId with e-mail verification required', () => {
  let verifying: ApiHarness;
  let verifyingApi: RunningApi;

  beforeAll(async () => {
    verifying = createApiHarness({ emailVerification: { required: true } });
    verifyingApi = await startApiServer(verifying.deps);
  });
  afterAll(async () => {
    await verifyingApi.close();
  });

  it('403 email_not_verified before anything else', async () => {
    const bearer = await login(verifyingApi.baseUrl);
    const response = await request(
      verifyingApi.baseUrl,
      'DELETE',
      characterPath('00000000-0000-4000-8000-000000000999'),
      { bearer, body: { confirmName: 'Lada' } },
    );
    expect(response.status).toBe(403);
    expect(response.body).toEqual(httpErrorBody('email_not_verified'));
    expect(
      await counterValue(verifying.metrics.charactersDeleted, { result: 'email_not_verified' }),
    ).toBe(1);
  });
});
