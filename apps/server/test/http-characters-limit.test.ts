/**
 * M4.9 (docs/milestones/M4.9.md §6.2): up to three characters per account. `GET /api/characters`
 * lists all of them oldest first with `maxCharacters: 3`; the fourth `POST` answers
 * `409 character_limit_reached {max: 3}`; concurrent creations at count 2 let exactly one win.
 * The content is the HTTP test bundle with `balance.character.max_per_account: 3` (the default
 * max-1 cases stay in http-api.test.ts).
 */
import type { ContentBundle } from '@ronnage/content-schema';
import {
  API_ROUTES,
  CharacterListResponseSchema,
  CreateCharacterResponseSchema,
  httpErrorBody,
  SessionResponseSchema,
} from '@ronnage/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
let ipCounter = 0;

beforeAll(async () => {
  harness = createApiHarness({
    content: threeCharacterContent(),
    rateLimits: { createCharacterPerAccount: { max: 30, windowS: 60 } },
  });
  api = await startApiServer(harness.deps);
});
afterAll(async () => {
  await api.close();
});

function call(method: string, path: string, options: RequestOptions = {}) {
  return request(api.baseUrl, method, path, options);
}

async function login(): Promise<string> {
  ipCounter += 1;
  const ip = `198.51.100.${200 + ipCounter}`;
  const email = testEmail('three');
  const password = testPassword();
  expect((await call('POST', API_ROUTES.register, { body: { email, password }, ip })).status).toBe(
    201,
  );
  const response = await call('POST', API_ROUTES.login, { body: { email, password }, ip });
  expect(response.status).toBe(200);
  return SessionResponseSchema.parse(response.body).accessToken;
}

const NAMES = ['Prvni', 'Druha', 'Treti', 'Ctvrta', 'Pata', 'Sesta'];
let nameCounter = 0;

/** A unique letters-only name per call (the memory repository's name index is global). */
function nextName(): string {
  nameCounter += 1;
  const suffix = String.fromCharCode(97 + (nameCounter % 26), 97 + Math.floor(nameCounter / 26));
  return `${NAMES[nameCounter % NAMES.length]}${suffix}`;
}

describe('/api/characters with three characters per account (M4.9)', () => {
  it('creates three, lists them oldest first with maxCharacters 3, refuses the fourth', async () => {
    const bearer = await login();
    const empty = await call('GET', API_ROUTES.characters, { bearer });
    expect(CharacterListResponseSchema.parse(empty.body)).toEqual({
      characters: [],
      maxCharacters: MAX,
    });

    const created = [];
    for (const classId of ['class.warden', 'class.rune_mage', 'class.warden']) {
      harness.clock.advance(1000); // distinct creation times
      const response = await call('POST', API_ROUTES.characters, {
        body: { name: nextName(), classId },
        bearer,
      });
      expect(response.status).toBe(201);
      created.push(CreateCharacterResponseSchema.parse(response.body).character);
      const list = CharacterListResponseSchema.parse(
        (await call('GET', API_ROUTES.characters, { bearer })).body,
      );
      expect(list.maxCharacters).toBe(MAX);
      expect(list.characters).toEqual(created);
    }

    const fourth = await call('POST', API_ROUTES.characters, {
      body: { name: nextName(), classId: 'class.warden' },
      bearer,
    });
    expect(fourth.status).toBe(409);
    expect(fourth.body).toEqual(httpErrorBody('character_limit_reached', { max: MAX }));
    const after = CharacterListResponseSchema.parse(
      (await call('GET', API_ROUTES.characters, { bearer })).body,
    );
    expect(after.characters.map((c) => c.id)).toEqual(created.map((c) => c.id));
  });

  it('lets exactly one of several concurrent creations win at count 2', async () => {
    const bearer = await login();
    for (let i = 0; i < 2; i++) {
      const response = await call('POST', API_ROUTES.characters, {
        body: { name: nextName(), classId: 'class.warden' },
        bearer,
      });
      expect(response.status).toBe(201);
    }
    const responses = await Promise.all(
      Array.from({ length: 4 }, () =>
        call('POST', API_ROUTES.characters, {
          body: { name: nextName(), classId: 'class.warden' },
          bearer,
        }),
      ),
    );
    expect(responses.filter((r) => r.status === 201)).toHaveLength(1);
    const refused = responses.filter((r) => r.status === 409);
    expect(refused).toHaveLength(3);
    for (const response of refused) {
      expect(response.body).toEqual(httpErrorBody('character_limit_reached', { max: MAX }));
    }
    const list = CharacterListResponseSchema.parse(
      (await call('GET', API_ROUTES.characters, { bearer })).body,
    );
    expect(list.characters).toHaveLength(MAX);
  });

  it('a name taken by another character of the same account is still refused', async () => {
    const bearer = await login();
    const name = nextName();
    expect(
      (
        await call('POST', API_ROUTES.characters, {
          body: { name, classId: 'class.warden' },
          bearer,
        })
      ).status,
    ).toBe(201);
    const again = await call('POST', API_ROUTES.characters, {
      body: { name: name.toUpperCase(), classId: 'class.warden' },
      bearer,
    });
    expect(again.status).toBe(409);
    expect(again.body).toEqual(httpErrorBody('character_name_taken'));
  });
});
