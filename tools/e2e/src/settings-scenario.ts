/**
 * M4.16 scenario `settings` (docs/milestones/M4.16.md §9, ADR 0056): the settings of an account through
 * `GET` and `PUT /api/settings`, as two devices of one player and a stranger use them. Fresh throwaway
 * accounts, HTTP only. Tokens and the password never appear in messages.
 *
 * 1. A fresh account has no sections; one device stores its keys, camera and the fog of a character.
 * 2. The second device: an older change loses, a newer one wins, an older format never replaces a
 *    newer one, fog is merged; both read the same.
 * 3. Refused: no token 401, unknown section, a section over its limit, a broken body 400.
 * 4. A stranger neither reads nor writes the sections of the character.
 * 4b. M4.18: the quests a character tracks, in their order and folded, are the same on another device after a new
 *    login; only that character has them.
 * 5. Deleting the character deletes its sections, the account keeps its own.
 */
import { isDeepStrictEqual } from 'node:util';
import {
  ACCOUNT_SETTINGS_SECTIONS,
  AccountSettingsResponseSchema,
  API_ROUTES,
  type SettingsChange,
  type StoredSettingsSection,
} from '@ronnage/protocol';
import { deleteCharacterRequest, ensureCharacter, listCharacters, loginOrRegister } from './api';
import { check } from './assert';
import { e2ePassword } from './config';
import { freshDeletePlayers } from './delete';
import { E2eHttp, expectError, expectOk, expectStatus } from './http';
import type { E2eOptions } from './m1';

const ROUTE = API_ROUTES.accountSettings;
/** 8 × 2 cells: the first cell, the last cell, both. */
const FOG = { first: 'AQA=', last: 'AIA=', both: 'AYA=' } as const;
const fogOf = (b: string) => ({ zones: { 'zone.e2e': { c: 8, r: 2, b } } });

const sectionOf = (sections: readonly StoredSettingsSection[], name: string) =>
  sections.find((section) => section.section === name);

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runSettings(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const password = e2ePassword();
  const players = freshDeletePlayers();
  const read = async (bearer: string) =>
    expectOk(await http.get(ROUTE, { bearer }), 200, AccountSettingsResponseSchema).sections;
  const write = async (bearer: string, ...sections: SettingsChange[]) =>
    expectOk(
      await http.put(ROUTE, { bearer, json: { sections } }),
      200,
      AccountSettingsResponseSchema,
    ).sections;

  log(`settings: ${baseUrl}`);
  log('1. a fresh account has nothing; the first device stores keys, camera and fog');
  const first = await loginOrRegister(http, players.a, password, log);
  const character = await ensureCharacter(http, first, players.a, log);
  check((await read(first.accessToken)).length === 0, 'a fresh account has stored settings');
  const keys: SettingsChange = {
    section: 'controls',
    format: 7,
    ageMs: 60_000,
    data: { device: 1 },
  };
  const fog = (b: string, ageMs: number): SettingsChange => ({
    section: 'fog',
    characterId: character.id,
    format: 1,
    ageMs,
    data: fogOf(b),
  });
  const stored = await write(
    first.accessToken,
    keys,
    { section: 'camera', format: 1, ageMs: 0, data: { zoom: 0.4 } },
    fog(FOG.first, 0),
  );
  check(stored.length === 3, `3 sections sent, ${stored.length} answered`);

  log('2. the second device: older loses, newer wins, an older format never, fog is merged');
  const second = await loginOrRegister(http, players.a, password, log);
  const older = await write(second.accessToken, { ...keys, ageMs: 3_600_000, data: { device: 2 } });
  check(older[0]?.data.device === 1, `an older change won: ${JSON.stringify(older)}`);
  const newer = await write(second.accessToken, { ...keys, ageMs: 0, data: { device: 2 } });
  check(newer[0]?.data.device === 2, `the newest change lost: ${JSON.stringify(newer)}`);
  const lower = await write(second.accessToken, {
    ...keys,
    format: 6,
    ageMs: 0,
    data: { device: 3 },
  });
  check(
    lower[0]?.format === 7 && lower[0].data.device === 2,
    `a lower format replaced a higher one: ${JSON.stringify(lower)}`,
  );
  const merged = await write(second.accessToken, fog(FOG.last, 1000));
  check(
    JSON.stringify(merged[0]?.data) === JSON.stringify(fogOf(FOG.both)),
    `fog not merged: ${JSON.stringify(merged)}`,
  );
  const seen = await read(first.accessToken);
  check(
    seen.length === 3 &&
      sectionOf(seen, 'controls')?.data.device === 2 &&
      sectionOf(seen, 'fog')?.characterId === character.id,
    `the first device reads ${JSON.stringify(seen)}`,
  );

  log('3. refusals: no token 401; unknown section, too large, broken body 400');
  expectError(await http.get(ROUTE), 401, 'unauthorized');
  expectError(await http.put(ROUTE, { json: { sections: [keys] } }), 401, 'unauthorized');
  const tooLarge = { text: 'x'.repeat(ACCOUNT_SETTINGS_SECTIONS.controls) };
  for (const json of [
    {},
    { sections: [] },
    { sections: [{ ...keys, section: 'graphics' }] },
    { sections: [{ ...keys, data: tooLarge }] },
  ]) {
    expectError(await http.put(ROUTE, { bearer: first.accessToken, json }), 400, 'invalid_request');
  }

  log('4. a stranger neither reads nor writes them');
  const stranger = await loginOrRegister(http, players.b, password, log);
  check((await read(stranger.accessToken)).length === 0, 'the stranger reads something');
  check(
    (await write(stranger.accessToken, fog(FOG.last, 0))).length === 0,
    'the stranger wrote a section of a foreign character',
  );

  log('4b. tracked quests: order and folding survive a new login on another device');
  const tracking = {
    tracked: ['quest.light_on_tower', 'quest.smoke_and_thyme', 'quest.honey_meadow'],
    folded: true,
  };
  await write(first.accessToken, {
    section: 'tracking',
    characterId: character.id,
    format: 1,
    ageMs: 0,
    data: tracking,
  });
  const other = await loginOrRegister(http, players.a, password, log);
  const own = sectionOf(await read(other.accessToken), 'tracking');
  check(
    own?.characterId === character.id && isDeepStrictEqual(own.data, tracking),
    `the other device reads ${JSON.stringify(own)}`,
  );
  check(
    sectionOf(await read(stranger.accessToken), 'tracking') === undefined,
    'the stranger reads the tracked quests',
  );

  log('5. deleting the character deletes its sections');
  await listCharacters(http, first);
  expectStatus(
    await deleteCharacterRequest(http, first.accessToken, character.id, character.name),
    204,
  );
  check(
    (await write(first.accessToken, fog(FOG.first, 0))).length === 0,
    'a section of the deleted character was stored',
  );
  const left = await read(first.accessToken);
  check(
    JSON.stringify(left.map(({ section }) => section)) === '["camera","controls"]',
    `left after the deletion: ${JSON.stringify(left)}`,
  );
}
