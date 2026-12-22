import {
  API_ROUTES,
  CharacterNameRefSchema,
  characterPath,
  confirmNameMatches,
  httpErrorBody,
} from '@ronnage/protocol';
import { describe, expect, it, vi } from 'vitest';
import { deleteCharacterRequest } from './api';
import {
  NOT_A_UUID,
  OFFLINE_DELETE_RETRY,
  deleteWhenOffline,
  freshDeletePlayers,
  otherCase,
} from './delete';
import type { E2eHttp, HttpResult, RequestOptions } from './http';

function result(status: number, body: unknown = null): HttpResult {
  return { method: 'DELETE', path: '/api/characters/x', status, headers: new Headers(), body };
}

describe('delete scenario identities', () => {
  it('creates two distinct .test accounts with valid letters-only names', () => {
    const { a, b } = freshDeletePlayers();
    expect(a.email).toMatch(/^e2e-delete-a-[0-9a-f]{12}@ronnage\.test$/);
    expect(b.email).toMatch(/^e2e-delete-b-[0-9a-f]{12}@ronnage\.test$/);
    for (const player of [a, b]) {
      expect(player.characterName).toMatch(/^\p{L}{3,16}$/u);
      expect(CharacterNameRefSchema.safeParse(player.characterName).success).toBe(true);
    }
    expect(a.characterName).not.toBe(b.characterName);
  });

  it('is deterministic with an injected random source and tag', () => {
    const first = freshDeletePlayers(() => 0, 'abcdef012345');
    expect(first.a).toEqual({
      label: 'A',
      email: 'e2e-delete-a-abcdef012345@ronnage.test',
      characterName: 'Mazalaaaaaaaa',
      classId: 'class.warden',
    });
    expect(first.b.characterName).toBe('Svedekaaaaaaaa');
  });
});

describe('otherCase', () => {
  it('swaps the case of every letter, also Czech ones, and never matches the confirmation', () => {
    expect(otherCase('Mazalxyz')).toBe('mAZALXYZ');
    expect(otherCase('Žofie')).toBe('žOFIE');
    for (const name of ['Mazalxyz', 'Žofie', 'Bořivoj']) {
      expect(otherCase(name)).not.toBe(name);
      expect(confirmNameMatches(otherCase(name), name)).toBe(false);
      expect(otherCase(otherCase(name))).toBe(name);
    }
  });
});

describe('deleteCharacterRequest', () => {
  it('sends DELETE to the character path with the confirm body, bearer optional', async () => {
    const calls: Array<[string, RequestOptions | undefined]> = [];
    const http = {
      delete: vi.fn((path: string, options?: RequestOptions) => {
        calls.push([path, options]);
        return Promise.resolve(result(204));
      }),
    } as unknown as E2eHttp;
    const id = '00000000-0000-4000-8000-000000000001';
    await deleteCharacterRequest(http, 'token', id, 'Mazal');
    await deleteCharacterRequest(http, null, NOT_A_UUID, 'Mazal');
    expect(calls[0]).toEqual([
      characterPath(id),
      { bearer: 'token', json: { confirmName: 'Mazal' } },
    ]);
    expect(calls[0]?.[0]).toBe(`${API_ROUTES.characters}/${id}`);
    expect(calls[1]).toEqual([
      `${API_ROUTES.characters}/${NOT_A_UUID}`,
      { json: { confirmName: 'Mazal' } },
    ]);
    expect(calls[1]?.[1]).not.toHaveProperty('csrf');
  });
});

describe('deleteWhenOffline', () => {
  it('returns the first answer when it is not character_online', async () => {
    const attempt = vi.fn(() => Promise.resolve(result(204)));
    const wait = vi.fn(() => Promise.resolve());
    await expect(deleteWhenOffline(attempt, wait)).resolves.toEqual({
      result: result(204),
      retries: 0,
    });
    expect(attempt).toHaveBeenCalledTimes(1);
    expect(wait).not.toHaveBeenCalled();
  });

  it('retries while the character is still despawning, then returns the 204', async () => {
    const answers = [
      result(409, httpErrorBody('character_online')),
      result(409, httpErrorBody('character_online')),
      result(204),
    ];
    const attempt = vi.fn(() => Promise.resolve(answers.shift() ?? result(500)));
    const wait = vi.fn(() => Promise.resolve());
    const outcome = await deleteWhenOffline(attempt, wait, { attempts: 5, delayMs: 7 });
    expect(outcome.result.status).toBe(204);
    expect(outcome.retries).toBe(2);
    expect(wait).toHaveBeenCalledTimes(2);
    expect(wait).toHaveBeenCalledWith(7);
  });

  it('gives up after the configured attempts and does not retry other errors', async () => {
    const online = vi.fn(() => Promise.resolve(result(409, httpErrorBody('character_online'))));
    const done = await deleteWhenOffline(online, () => Promise.resolve(), {
      attempts: 3,
      delayMs: 0,
    });
    expect(online).toHaveBeenCalledTimes(3);
    expect(done.retries).toBe(2);
    expect(done.result.status).toBe(409);

    const limit = vi.fn(() =>
      Promise.resolve(result(409, httpErrorBody('character_limit_reached'))),
    );
    await deleteWhenOffline(limit, () => Promise.resolve());
    expect(limit).toHaveBeenCalledTimes(1);
    const rate = vi.fn(() => Promise.resolve(result(429, httpErrorBody('rate_limited'))));
    await deleteWhenOffline(rate, () => Promise.resolve());
    expect(rate).toHaveBeenCalledTimes(1);
  });

  it('keeps the default retry budget small (the delete rate limit is 10 per 10 min)', () => {
    expect(OFFLINE_DELETE_RETRY.attempts).toBeLessThanOrEqual(6);
    expect(OFFLINE_DELETE_RETRY.attempts * OFFLINE_DELETE_RETRY.delayMs).toBeLessThanOrEqual(5_000);
  });
});
