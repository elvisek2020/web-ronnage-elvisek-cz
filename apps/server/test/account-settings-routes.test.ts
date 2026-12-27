/**
 * M4.16 (ADR 0056, docs/milestones/M4.16.md §9): `GET` and `PUT /api/settings` over HTTP: Bearer, limits,
 * Zod, ages instead of times, no e-mail gate, metrics, and a log without the content.
 */
import {
  ACCOUNT_SETTINGS_LIMITS,
  ACCOUNT_SETTINGS_SECTIONS,
  AccountSettingsResponseSchema,
  API_ROUTES,
  httpErrorBody,
  type SettingsChange,
} from '@ronnage/protocol';
import { pino } from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createAccessTokenService } from '../src/auth/tokens';
import {
  type ApiHarness,
  createApiHarness,
  request,
  type RequestOptions,
  type RunningApi,
  startApiServer,
  TEST_JWT_SECRET,
  testEmail,
} from './support-http';

const LIMIT = 40;
let harness: ApiHarness;
let api: RunningApi;
const log: string[] = [];

beforeAll(async () => {
  harness = createApiHarness({
    rateLimits: {
      settingsReadPerAccount: { max: LIMIT, windowS: 60 },
      settingsWritePerAccount: { max: LIMIT, windowS: 60 },
    },
    emailVerification: { required: true },
  });
  const logger = pino({ level: 'trace' }, { write: (line: string) => void log.push(line) });
  api = await startApiServer({ ...harness.deps, logger });
});
afterAll(async () => {
  await api.close();
});
beforeEach(() => {
  harness.accountSettings.failing = false;
});

/** A fresh (unverified) account. */
async function account(): Promise<{ accountId: string; bearer: string }> {
  const created = await harness.accounts.create({
    email: testEmail('settings'),
    passwordHash: 'x',
  });
  if (!created.ok) throw new Error('account not created');
  const tokens = createAccessTokenService({
    secret: TEST_JWT_SECRET,
    ttlS: 900,
    now: harness.clock.now,
  });
  const { token } = await tokens.issue(created.account.id, created.account.credentialsEpoch);
  return { accountId: created.account.id, bearer: token };
}
async function newCharacter(accountId: string): Promise<string> {
  const name = `N${Math.random().toString(36).slice(2)}`;
  const created = await harness.characters.create(
    {
      accountId,
      name,
      nameKey: name,
      classId: 'class.warden',
      zoneId: 'z',
      x: 0,
      z: 0,
      hp: 1,
      mp: 1,
    },
    5,
  );
  if (!created.ok) throw new Error('character not created');
  return created.character.id;
}
const get = (options: RequestOptions) =>
  request(api.baseUrl, 'GET', API_ROUTES.accountSettings, options);
const put = (bearer: string, ...sections: SettingsChange[]) =>
  request(api.baseUrl, 'PUT', API_ROUTES.accountSettings, { bearer, body: { sections } });
const change = (patch: Partial<SettingsChange> = {}): SettingsChange =>
  ({ section: 'controls', format: 7, ageMs: 0, data: { n: 1 }, ...patch }) as SettingsChange;
async function counted(labels: Record<string, string>): Promise<number> {
  const { values } = await harness.metrics.comfort.accountSettings.get();
  return values
    .filter((v) => {
      const sample = v.labels as Record<string, unknown>;
      return Object.entries(labels).every(([key, want]) => sample[key] === want);
    })
    .reduce((sum, v) => sum + v.value, 0);
}

describe('/api/settings', () => {
  it('an unverified account stores and reads its sections; the age grows', async () => {
    const { accountId, bearer } = await account();
    const hero = await newCharacter(accountId);
    const empty = await get({ bearer });
    expect(empty.status).toBe(200);
    expect(empty.headers.get('cache-control')).toBe('no-store');
    expect(empty.body).toEqual({ sections: [] });

    const pins = change({ section: 'pins', characterId: hero.toUpperCase(), format: 1 });
    const stored = await put(bearer, change({ ageMs: 5000 }), pins);
    expect(stored.status).toBe(200);
    expect(AccountSettingsResponseSchema.parse(stored.body)).toEqual({
      sections: [
        { section: 'controls', format: 7, ageMs: 5000, data: { n: 1 } },
        { section: 'pins', characterId: hero, format: 1, ageMs: 0, data: { n: 1 } },
      ],
    });
    harness.clock.advance(1000);
    expect((await get({ bearer })).body).toMatchObject({
      sections: [{ ageMs: 6000 }, { ageMs: 1000 }],
    });
    // Older than what is stored: the answer is what won.
    const late = await put(bearer, change({ ageMs: 60_000, data: { n: 'old' } }));
    expect(late.body).toMatchObject({ sections: [{ ageMs: 6000, data: { n: 1 } }] });
  });

  it('401 without a token', async () => {
    expect((await get({})).body).toEqual(httpErrorBody('unauthorized'));
    expect((await put('nope', change())).status).toBe(401);
  });

  it('400 for everything that is not exactly the request, and nothing is stored', async () => {
    const { accountId, bearer } = await account();
    const hero = await newCharacter(accountId);
    const before = await counted({ method: 'put', result: 'invalid_request' });
    const bodies: RequestOptions[] = [
      { body: {} },
      { body: { sections: [] } },
      { body: { sections: [change({ section: 'graphics' as 'view' })] } },
      { body: { sections: [change({ characterId: hero })] } },
      { body: { sections: [change({ section: 'fog' as 'view' })] } },
      { body: { sections: [change({ ageMs: -1 })] } },
      { body: { sections: [change({ format: 0 })] } },
      { body: { sections: [change({ data: [] as unknown as Record<string, unknown> })] } },
      { body: { sections: [change()], extra: 1 } },
      { body: { sections: Array.from({ length: 17 }, () => change()) } },
      { rawBody: '{"sections": ' },
      {
        rawBody: JSON.stringify({ sections: [change()] }),
        headers: { 'content-type': 'text/plain' },
      },
      // PostgreSQL cannot store these in jsonb.
      { body: { sections: [change({ data: { text: 'a\u0000b' } })] } },
      { body: { sections: [change({ data: { text: '\ud800' } })] } },
      // Over the limit of the section, counted in bytes.
      {
        body: {
          sections: [
            change({
              section: 'chat',
              data: { t: 'ž'.repeat(ACCOUNT_SETTINGS_SECTIONS.chat / 2) },
            }),
          ],
        },
      },
      { rawBody: ' '.repeat(ACCOUNT_SETTINGS_LIMITS.bodyLimitBytes + 1) },
    ];
    for (const options of bodies) {
      const response = await request(api.baseUrl, 'PUT', API_ROUTES.accountSettings, {
        bearer,
        ...options,
      });
      expect(response.status, JSON.stringify(options).slice(0, 120)).toBe(400);
      expect(response.body).toEqual(httpErrorBody('invalid_request'));
    }
    expect(await counted({ method: 'put', result: 'invalid_request' })).toBe(
      before + bodies.length,
    );
    expect((await get({ bearer })).body).toEqual({ sections: [] });
    // An escaped backslash is ordinary text.
    expect((await put(bearer, change({ data: { text: '\\u0000 \\ud800 😀' } }))).status).toBe(200);
  });

  it('sections of a character of somebody else are left out', async () => {
    const owner = await account();
    const hero = await newCharacter(owner.accountId);
    const stranger = await account();
    const answer = await put(
      stranger.bearer,
      change({ section: 'pins', characterId: hero, format: 1 }),
    );
    expect(answer.status).toBe(200);
    expect(answer.body).toEqual({ sections: [] });
    expect((await get({ bearer: owner.bearer })).body).toEqual({ sections: [] });
  });

  it('429 per account and method', async () => {
    const { bearer } = await account();
    for (let i = 0; i < LIMIT; i++) expect((await get({ bearer })).status).toBe(200);
    const limited = await get({ bearer });
    expect(limited.status).toBe(429);
    expect((await put(bearer, change())).status).toBe(200);
    expect((await get({ bearer: (await account()).bearer })).status).toBe(200);
    expect(await counted({ method: 'get', result: 'rate_limited' })).toBe(1);
  });

  it('500 when the database is away; the content never reaches the log', async () => {
    const { bearer } = await account();
    harness.accountSettings.failing = true;
    const secret = 'tajna-hodnota-nastaveni';
    const failed = await put(bearer, change({ data: { secret } }));
    expect(failed.status).toBe(500);
    expect(failed.body).toEqual(httpErrorBody('server_error'));
    expect((await get({ bearer })).status).toBe(500);
    harness.accountSettings.failing = false;
    expect((await put(bearer, change({ data: { secret } }))).status).toBe(200);
    expect(log.some((line) => line.includes('account settings not stored'))).toBe(true);
    expect(log.some((line) => line.includes(secret))).toBe(false);
  });
});
