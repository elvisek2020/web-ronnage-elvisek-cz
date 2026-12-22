import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { API_ROUTES, httpErrorBody } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { extraCharacterName, fillCharacterSlots, type E2eSession } from './api';
import type { E2eHttp, HttpResult } from './http';
import { M1_MAX_CHARACTERS } from './m1';

const SESSION: E2eSession = {
  accountId: '00000000-0000-4000-8000-000000000001',
  email: 'e2e-a@ronnage.test',
  emailVerified: true,
  accessToken: 'token',
  refreshCookie: 'cookie',
};
const PLAYER = {
  label: 'A',
  email: 'e2e-a@ronnage.test',
  characterName: 'Prvni',
  classId: 'class.warden',
};

/** A valid uuid for index `i` (the list schema checks the id format). */
function uuid(i: number): string {
  return `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
}

function summary(id: string, name: string) {
  return {
    id,
    name,
    classId: 'class.warden',
    level: 1,
    zoneId: 'zone.greenhollow',
    appearance: {},
  };
}

function result(method: string, status: number, body: unknown): HttpResult {
  return { method, path: API_ROUTES.characters, status, headers: new Headers(), body };
}

/** A fake API holding `count` characters with limit `max` (only what fillCharacterSlots calls). */
function fakeApi(count: number, max: number) {
  const characters = Array.from({ length: count }, (_, i) => summary(uuid(i), `Postava${i}`));
  const posted: string[] = [];
  const http = {
    get: () =>
      Promise.resolve(result('GET', 200, { characters: [...characters], maxCharacters: max })),
    post: (_path: string, options: { json: { name: string } }) => {
      posted.push(options.json.name);
      if (characters.length >= max) {
        return Promise.resolve(
          result('POST', 409, httpErrorBody('character_limit_reached', { max })),
        );
      }
      const created = summary(uuid(characters.length), options.json.name);
      characters.push(created);
      return Promise.resolve(result('POST', 201, { character: created }));
    },
  } as unknown as E2eHttp;
  return { http, characters, posted };
}

describe('m1 step 3b (M4.9: more characters)', () => {
  it('M1_MAX_CHARACTERS matches content/balance.yaml character.max_per_account', () => {
    const file = fileURLToPath(new URL('../../../content/balance.yaml', import.meta.url));
    const yaml = readFileSync(file, 'utf8');
    const block = /^character:\n((?:[ \t]+.*\n|\s*\n)+)/m.exec(yaml)?.[1] ?? '';
    expect(Number(/^\s+max_per_account:\s*(\d+)/m.exec(block)?.[1])).toBe(M1_MAX_CHARACTERS);
  });

  it('makes letters-only extra names of at most 16 characters', () => {
    expect(extraCharacterName(() => 0)).toBe('Druhaaaaaaaaa');
    const name = extraCharacterName();
    expect(name).toMatch(/^Druha[a-z]{8}$/);
    expect(name.length).toBeLessThanOrEqual(16);
  });

  it('fills the slots from one character, keeps the first first and ends with the 409', async () => {
    const { http, characters, posted } = fakeApi(1, 3);
    const filled = await fillCharacterSlots(http, SESSION, PLAYER, 3, () => undefined);
    expect(filled.created).toBe(2);
    expect(filled.maxCharacters).toBe(3);
    expect(filled.characters.map((c) => c.id)).toEqual([uuid(0), uuid(1), uuid(2)]);
    expect(characters).toHaveLength(3);
    // Two creations and the refused fourth.
    expect(posted).toHaveLength(3);
  });

  it('passes on an account that is already full (persistent test accounts)', async () => {
    const { http, posted } = fakeApi(3, 3);
    const filled = await fillCharacterSlots(http, SESSION, PLAYER, 3, () => undefined);
    expect(filled.created).toBe(0);
    expect(posted).toHaveLength(1);
  });

  it('fails when the server reports another maximum', async () => {
    const { http } = fakeApi(1, 1);
    await expect(fillCharacterSlots(http, SESSION, PLAYER, 3, () => undefined)).rejects.toThrow(
      /maxCharacters 1, expected 3/,
    );
  });
});
