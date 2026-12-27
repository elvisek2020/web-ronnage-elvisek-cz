/** M4.19 (docs/milestones/M4.19.md §7): `GET /api/hall-of-fame` over HTTP. */
import { randomUUID } from 'node:crypto';
import { API_ROUTES, HallOfFameResponseSchema, httpErrorBody } from '@ronnage/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FameCharacter } from '../src/fame/types';
import { createMemoryHallOfFameRepository } from '../src/persistence';
import {
  type ApiHarness,
  counterValue,
  createApiHarness,
  request,
  type RunningApi,
  startApiServer,
  testEmail,
} from './support-http';

const LIMIT = 12;
const rows: FameCharacter[] = [];
let broken = false;
let harness: ApiHarness;
let api: RunningApi;

beforeAll(async () => {
  const memory = createMemoryHallOfFameRepository(rows);
  harness = createApiHarness({
    rateLimits: { hallOfFamePerAccount: { max: LIMIT, windowS: 60 } },
    hallOfFame: {
      characters: (limit, now) =>
        broken ? Promise.reject(new Error('down')) : memory.characters(limit, now),
    },
  });
  api = await startApiServer(harness.deps);
});
afterAll(async () => {
  await api.close();
});

async function player(): Promise<{ accountId: string; bearer: string }> {
  const created = await harness.accounts.create({ email: testEmail('fame'), passwordHash: 'x' });
  if (!created.ok) throw new Error(created.reason);
  const { id: accountId, credentialsEpoch } = created.account;
  const { token: bearer } = await harness.deps.tokens.issue(accountId, credentialsEpoch);
  return { accountId, bearer };
}
const get = (query = '', bearer?: string) =>
  request(api.baseUrl, 'GET', `${API_ROUTES.hallOfFame}${query}`, bearer ? { bearer } : {});

describe('GET /api/hall-of-fame', () => {
  it('needs a session of a player', async () => {
    expect((await get()).status).toBe(401);
    expect((await get('', 'nonsense')).status).toBe(401);
    const bot = await harness.deps.tokens.issueBot(randomUUID(), 60);
    expect((await get('', bot.token)).status).toBe(401);
  });

  it('is closed until the e-mail is verified, like the characters', async () => {
    const strict = createApiHarness({ emailVerification: { required: true } });
    const running = await startApiServer(strict.deps);
    try {
      const created = await strict.accounts.create({
        email: 'nova@example.test',
        passwordHash: 'fake$heslo',
      });
      if (!created.ok) throw new Error(created.reason);
      const { token: bearer } = await strict.deps.tokens.issue(created.account.id, 0);
      const ask = () => request(running.baseUrl, 'GET', API_ROUTES.hallOfFame, { bearer });
      const refused = await ask();
      expect(refused.status).toBe(403);
      expect(refused.body).toEqual(httpErrorBody('email_not_verified'));
      const unknown = await strict.deps.tokens.issue(randomUUID(), 0);
      expect(
        (await request(running.baseUrl, 'GET', API_ROUTES.hallOfFame, { bearer: unknown.token }))
          .status,
      ).toBe(401);
    } finally {
      await running.close();
    }
  });

  it('a database that never answered is a server error without details', async () => {
    broken = true;
    const answer = await get('', (await player()).bearer);
    expect(answer.status).toBe(500);
    expect(answer.body).toEqual(httpErrorBody('server_error'));
    broken = false;
    harness.clock.advance(60_000);
  });

  it('answers with the boards and the own place', async () => {
    const { accountId, bearer } = await player();
    const base = { classId: 'class.warden', quests: 0, discoveries: 0 };
    rows.push(
      { ...base, characterId: randomUUID(), accountId, name: 'Vlasta', level: 2, xp: 264 },
      {
        ...base,
        characterId: randomUUID(),
        accountId: randomUUID(),
        name: 'Bára',
        level: 4,
        xp: 0,
      },
    );
    const answer = await get(`?character=${rows[0]?.characterId.toUpperCase()}`, bearer);
    expect(answer.status).toBe(200);
    expect(answer.headers.get('cache-control')).toBe('no-store');
    const body = HallOfFameResponseSchema.parse(answer.body);
    expect(body.boards.level.map(({ name, rank }) => [rank, name])).toEqual([
      [1, 'Bára'],
      [2, 'Vlasta'],
    ]);
    expect(body.own).toEqual({
      level: { ...base, rank: 2, name: 'Vlasta', level: 2, xpPct: 50 },
      quests: null,
      discoveries: null,
    });
    expect(JSON.stringify(answer.body)).not.toContain(accountId);
  });

  it('refuses a malformed character and too many questions', async () => {
    const { bearer } = await player();
    expect((await get('?character=x', bearer)).status).toBe(400);
    expect((await get('?character=x&character=y', bearer)).status).toBe(400);
    for (let i = 2; i < LIMIT; i++) expect((await get('', bearer)).status).toBe(200);
    const refused = await get('', bearer);
    expect(refused.status).toBe(429);
    expect(refused.headers.get('retry-after')).not.toBeNull();
    expect(await counterValue(harness.metrics, 'httpRateLimited', { route: 'hall_of_fame' })).toBe(
      1,
    );
    expect((await get('', (await player()).bearer)).status).toBe(200);
  });
});
