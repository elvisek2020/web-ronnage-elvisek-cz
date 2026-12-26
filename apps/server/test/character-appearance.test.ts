/**
 * M4.3 (spec §6.2–§6.5, ADR 0015): appearance in the character service, `/api/characters` and
 * `/api/meta`. Content is the HTTP test content with RICH_APPEARANCE (not the real catalog).
 */
import { randomUUID } from 'node:crypto';
import {
  API_ROUTES,
  CharacterListResponseSchema,
  CreateCharacterResponseSchema,
  httpErrorBody,
  MetaResponseSchema,
  SessionResponseSchema,
} from '@ronnage/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCharacterService, toCharacterSummary } from '../src/characters/service';
import type { CharacterRecord } from '../src/characters/types';
import { createMemoryCharacterRepository } from '../src/persistence';
import { appearanceRulesOf } from '@ronnage/shared';
import { RICH_DEFAULTS, withRichAppearance } from './fixtures';
import {
  type ApiHarness,
  counterValue,
  createApiHarness,
  httpTestContent,
  request,
  type RequestOptions,
  type RunningApi,
  startApiServer,
  testEmail,
  testPassword,
} from './support-http';

const content = withRichAppearance(httpTestContent());

function service() {
  const characters = createMemoryCharacterRepository({ now: () => 0 });
  return { characters, service: createCharacterService({ characters, content }) };
}

describe('character service appearance (M4.3 §6.2)', () => {
  it('stores and returns the class defaults when no appearance is sent', async () => {
    const { characters, service: svc } = service();
    const accountId = randomUUID();
    const result = await svc.create(accountId, { name: 'Brana', classId: 'class.warden' });
    expect(result).toMatchObject({ ok: true });
    if (!result.ok) return;
    expect(result.character.appearance).toEqual(RICH_DEFAULTS['class.warden']);
    const stored = await characters.findOwned(accountId, result.character.id);
    expect(stored?.appearance).toEqual(RICH_DEFAULTS['class.warden']);
  });

  it('stores an explicit valid choice completed with defaults', async () => {
    const { characters, service: svc } = service();
    const accountId = randomUUID();
    const result = await svc.create(accountId, {
      name: 'Hvozd',
      classId: 'class.rune_mage',
      appearance: { body: 'sturdy', hair: 'none' },
    });
    if (!result.ok) throw new Error(result.error);
    const full = { body: 'sturdy', skin: 'tan', hair: 'none' };
    expect(result.character.appearance).toEqual(full);
    expect((await characters.findOwned(accountId, result.character.id))?.appearance).toEqual(full);
    expect((await svc.list(accountId)).characters[0]?.appearance).toEqual(full);
  });

  it.each([
    ['unknown slot', { wings: 'big' }, 'wings'],
    ['unknown option', { skin: 'green' }, 'skin'],
    ['deprecated option', { skin: 'ashen' }, 'skin'],
    ['class-disallowed option', { hair: 'crest' }, 'hair'],
  ])('rejects an %s with appearance_invalid and the slot', async (_label, appearance, slot) => {
    const { characters, service: svc } = service();
    const accountId = randomUUID();
    const result = await svc.create(accountId, {
      name: 'Brana',
      classId: 'class.rune_mage',
      appearance,
    });
    expect(result).toEqual({
      ok: false,
      error: 'appearance_invalid',
      params: { slot },
      outcome: 'appearance_invalid',
    });
    expect(await characters.listByAccount(accountId)).toEqual([]);
  });

  it('checks the class before the appearance and the appearance before the name', async () => {
    const { service: svc } = service();
    expect(
      await svc.create(randomUUID(), {
        name: 'Brana',
        classId: 'class.nobody',
        appearance: { wings: 'big' },
      }),
    ).toMatchObject({ ok: false, error: 'class_unknown' });
    expect(
      await svc.create(randomUUID(), {
        name: 'x',
        classId: 'class.warden',
        appearance: { wings: 'big' },
      }),
    ).toMatchObject({ ok: false, error: 'appearance_invalid' });
    // A bad appearance does not reserve the name: the same name still works afterwards.
    const accountId = randomUUID();
    expect(
      await svc.create(accountId, {
        name: 'Kmen',
        classId: 'class.warden',
        appearance: { skin: 'ashen' },
      }),
    ).toMatchObject({ ok: false, error: 'appearance_invalid' });
    expect(await svc.create(accountId, { name: 'Kmen', classId: 'class.warden' })).toMatchObject({
      ok: true,
    });
  });

  it('resolves stored values in summaries (old rows, removed options, deprecated kept)', () => {
    const rules = appearanceRulesOf(content);
    const record = (appearance: Record<string, string>): CharacterRecord => ({
      id: randomUUID(),
      accountId: randomUUID(),
      name: 'Brana',
      classId: 'class.warden',
      level: 3,
      xp: 0,
      sp: 0,
      zoneId: 'zone.test_meadow',
      x: 0,
      z: 0,
      heading: 0,
      hp: 1,
      mp: 1,
      karma: 0,
      pkCount: 0,
      answer: null,
      answerRank: 0,
      appearance,
      version: 1,
      createdAt: new Date(0),
      lastPlayedAt: null,
    });
    expect(toCharacterSummary(record({}), rules).appearance).toEqual(RICH_DEFAULTS['class.warden']);
    expect(
      toCharacterSummary(record({ skin: 'ashen', hair: 'gone', cape: 'red' }), rules).appearance,
    ).toEqual({ body: 'sturdy', skin: 'ashen', hair: 'crest' });
  });
});

describe('/api/characters and /api/meta appearance (M4.3 §6.2–§6.3)', () => {
  let harness: ApiHarness;
  let api: RunningApi;
  let ipCounter = 0;

  beforeAll(async () => {
    harness = createApiHarness();
    api = await startApiServer({ ...harness.deps, content });
  });
  afterAll(async () => {
    await api.close();
  });

  const call = (method: string, path: string, options: RequestOptions = {}) =>
    request(api.baseUrl, method, path, options);

  async function login(): Promise<string> {
    ipCounter += 1;
    const ip = `203.0.113.${ipCounter}`;
    const email = testEmail('look');
    const password = testPassword();
    expect(
      (await call('POST', API_ROUTES.register, { body: { email, password }, ip })).status,
    ).toBe(201);
    const response = await call('POST', API_ROUTES.login, { body: { email, password }, ip });
    return SessionResponseSchema.parse(response.body).accessToken;
  }

  it('serves the catalog without deprecated options and the class defaults', async () => {
    const meta = MetaResponseSchema.parse((await call('GET', API_ROUTES.meta)).body);
    expect(meta.appearance.slots.map((slot) => slot.id)).toEqual(['body', 'skin', 'hair']);
    expect(meta.appearance.slots[1]?.options).toEqual([
      { id: 'fair', nameKey: 'appearance.skin.fair', color: '#ecc7ab' },
      { id: 'tan', nameKey: 'appearance.skin.tan', color: '#ad7c55' },
    ]);
    expect(meta.appearance.slots[2]?.options[2]).toEqual({
      id: 'crest',
      nameKey: 'appearance.hair.crest',
      classes: ['class.warden'],
    });
    expect(
      Object.fromEntries(meta.classes.map((entry) => [entry.id, entry.appearanceDefaults])),
    ).toEqual({
      'class.rune_mage': RICH_DEFAULTS['class.rune_mage'],
      'class.warden': RICH_DEFAULTS['class.warden'],
    });
  });

  it('creates with an appearance and lists it resolved', async () => {
    const bearer = await login();
    const created = await call('POST', API_ROUTES.characters, {
      body: { name: 'Lomnice', classId: 'class.warden', appearance: { skin: 'tan' } },
      bearer,
    });
    expect(created.status).toBe(201);
    const { character } = CreateCharacterResponseSchema.parse(created.body);
    expect(character.appearance).toEqual({ body: 'sturdy', skin: 'tan', hair: 'crest' });
    const list = CharacterListResponseSchema.parse(
      (await call('GET', API_ROUTES.characters, { bearer })).body,
    );
    expect(list.characters).toEqual([character]);
  });

  it('answers 400 appearance_invalid with params.slot and counts it', async () => {
    const bearer = await login();
    const before = await counterValue(harness.metrics, 'charactersCreated', {
      result: 'appearance_invalid',
    });
    const response = await call('POST', API_ROUTES.characters, {
      body: { name: 'Brod', classId: 'class.rune_mage', appearance: { hair: 'crest' } },
      bearer,
    });
    expect(response.status).toBe(400);
    expect(response.body).toEqual(httpErrorBody('appearance_invalid', { slot: 'hair' }));
    expect(
      await counterValue(harness.metrics, 'charactersCreated', { result: 'appearance_invalid' }),
    ).toBe(before + 1);
    expect(
      CharacterListResponseSchema.parse((await call('GET', API_ROUTES.characters, { bearer })).body)
        .characters,
    ).toEqual([]);
  });

  it('answers 400 invalid_request for 13 slots or non-snake ids', async () => {
    const bearer = await login();
    const thirteen = Object.fromEntries(
      Array.from({ length: 13 }, (_, index) => [`s${index}`, 'x']),
    );
    for (const appearance of [thirteen, { Body: 'sturdy' }, { body: 'x'.repeat(33) }, 'sturdy']) {
      const response = await call('POST', API_ROUTES.characters, {
        body: { name: 'Brod', classId: 'class.warden', appearance },
        bearer,
      });
      expect(response.status).toBe(400);
      expect(response.body).toEqual(httpErrorBody('invalid_request'));
    }
  });
});
