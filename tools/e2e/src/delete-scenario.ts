/**
 * M4.11 scenario `delete` (docs/milestones/M4.11.md §13, ADR 0042): character deletion through
 * `DELETE /api/characters/:characterId` on two fresh throwaway accounts verified through the dev
 * mail sink. Checks the typed-name confirmation (400), foreign / unknown / malformed ids (404), the
 * missing token (401), a character in the zone (409 `character_online`), the soft delete (204, gone
 * from the list, name free again, the per-account limit counts live characters only), a join with
 * the deleted id (4005) and deleting every character (empty lobby). HTTP + WebSocket only.
 * Pure of console output; `cli.ts` prints. Tokens, cookies and the password never appear in
 * messages.
 *
 * Rate limit: account A sends 8 DELETE requests (plus at most a few retries right after the
 * leave), within the per-account limit of 10 per 600 s even with `HTTP_RATE_LIMIT_SCALE` 1.
 */
import {
  API_ROUTES,
  CreateCharacterResponseSchema,
  ERROR_CODES,
  PROTOCOL_VERSION,
  type CharacterSummary,
} from '@ronnage/protocol';
import { randomUUID } from 'node:crypto';
import {
  deleteCharacterRequest,
  ensureCharacter,
  fillCharacterSlots,
  listCharacters,
  loginOrRegister,
  type E2eSession,
} from './api';
import { check, sleep } from './assert';
import { e2ePassword } from './config';
import { deleteWhenOffline, freshDeletePlayers, NOT_A_UUID, otherCase } from './delete';
import { E2eHttp, expectError, expectOk, expectStatus } from './http';
import { M1_MAX_CHARACTERS, type E2eOptions } from './m1';
import { expectJoinRejected, joinOptions, joinZone, type ZoneClient } from './zone';

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runDelete(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const password = e2ePassword();
  const players = freshDeletePlayers();
  const open: ZoneClient[] = [];

  log(`delete: ${baseUrl} (protocol v${PROTOCOL_VERSION})`);
  try {
    // 1. Two fresh verified accounts; A fills its slots, the 4th is refused --------------------
    log(`1. fresh accounts A and B; A creates ${M1_MAX_CHARACTERS} characters, the next is 409`);
    const a = await loginOrRegister(http, players.a, password, log);
    const b = await loginOrRegister(http, players.b, password, log);
    await ensureCharacter(http, a, players.a, log);
    const filled = await fillCharacterSlots(http, a, players.a, M1_MAX_CHARACTERS, log);
    check(
      filled.characters.length === M1_MAX_CHARACTERS,
      `A: ${filled.characters.length} characters, expected ${M1_MAX_CHARACTERS}`,
    );
    const [first, second, third] = filled.characters;
    check(first && second && third, 'A: three characters expected');

    // 2. Wrong confirmation: another text and the right name in another case --------------------
    log('2. wrong confirmations → 400 character_confirm_mismatch');
    expectError(
      await deleteCharacterRequest(http, a.accessToken, first.id, 'x'),
      400,
      'character_confirm_mismatch',
    );
    const swapped = otherCase(first.name);
    check(swapped !== first.name, `otherCase(${first.name}) did not change the name`);
    expectError(
      await deleteCharacterRequest(http, a.accessToken, first.id, swapped),
      400,
      'character_confirm_mismatch',
    );
    await expectCharacterCount(http, a, M1_MAX_CHARACTERS, 'after the refused confirmations');

    // 3. Foreign, unknown, malformed id, malformed body, no token -------------------------------
    log('3. foreign / unknown / malformed id → 404, malformed body → 400, no token → 401');
    expectError(
      await deleteCharacterRequest(http, b.accessToken, first.id, first.name),
      404,
      'not_found',
    );
    expectError(
      await deleteCharacterRequest(http, b.accessToken, randomUUID(), first.name),
      404,
      'not_found',
    );
    expectError(
      await deleteCharacterRequest(http, b.accessToken, NOT_A_UUID, first.name),
      404,
      'not_found',
    );
    expectError(
      await http.delete(`${API_ROUTES.characters}/${first.id}`, {
        bearer: b.accessToken,
        json: { confirmName: first.name, extra: true },
      }),
      400,
      'invalid_request',
    );
    expectError(
      await deleteCharacterRequest(http, null, first.id, first.name),
      401,
      'unauthorized',
    );
    await expectCharacterCount(http, a, M1_MAX_CHARACTERS, "after B's attempts");

    // 4. In the zone → 409; after the leave → 204 ---------------------------------------------
    log(`4. ${second.name} in the zone → 409 character_online; after the leave → 204`);
    const zone = track(
      open,
      await joinZone(baseUrl, 'A (second character)', joinOptions(a.accessToken, second.id)),
    );
    await zone.ready();
    expectError(
      await deleteCharacterRequest(http, a.accessToken, second.id, second.name),
      409,
      'character_online',
    );
    await expectCharacterCount(http, a, M1_MAX_CHARACTERS, 'after the refused online delete');
    await zone.leave();
    // The list waits for the leave save (CharacterSaveBarrier); the delete route does too.
    await listCharacters(http, a);
    const offline = await deleteWhenOffline(
      () => deleteCharacterRequest(http, a.accessToken, second.id, second.name),
      sleep,
    );
    expectStatus(offline.result, 204);
    check(offline.result.body === null, 'DELETE 204: the response has a body');
    log(
      `  A: ${second.name} deleted${offline.retries > 0 ? ` (after ${offline.retries} retries while despawning)` : ''}`,
    );

    // 5. The list no longer shows it --------------------------------------------------------------
    log('5. GET /api/characters lists the two live characters only');
    const afterDelete = await listCharacters(http, a);
    check(
      afterDelete.maxCharacters === M1_MAX_CHARACTERS,
      `A: maxCharacters ${afterDelete.maxCharacters}, expected ${M1_MAX_CHARACTERS}`,
    );
    check(
      sameIds(afterDelete.characters, [first, third]),
      `A: list ${describe(afterDelete.characters)}, expected ${describe([first, third])}`,
    );

    // 6. The name is free again and the slot counts as free -------------------------------------
    log(`6. a new character named ${second.name} → 201, then the account is full again (409)`);
    const reused = expectOk(
      await http.post(API_ROUTES.characters, {
        bearer: a.accessToken,
        json: { name: second.name, classId: players.a.classId },
      }),
      201,
      CreateCharacterResponseSchema,
    ).character;
    check(
      reused.name === second.name && reused.id !== second.id,
      `A: re-created ${reused.name} (${reused.id}), expected the name ${second.name} with a new id`,
    );
    const refilled = await fillCharacterSlots(http, a, players.a, M1_MAX_CHARACTERS, log);
    check(refilled.created === 0, `A: ${refilled.created} characters created, expected 0`);
    check(
      sameIds(refilled.characters, [first, third, reused]),
      `A: list ${describe(refilled.characters)}, expected ${describe([first, third, reused])}`,
    );

    // 7. Joining with the deleted id → 4005 -----------------------------------------------------
    log('7. join with the deleted id → 4005 character_not_found');
    await expectJoinRejected(
      baseUrl,
      'A (deleted character)',
      joinOptions(a.accessToken, second.id),
      ERROR_CODES.character_not_found.code,
    );

    // 8. Deleting it again → 404 ----------------------------------------------------------------
    log('8. DELETE of the deleted id again → 404');
    expectError(
      await deleteCharacterRequest(http, a.accessToken, second.id, second.name),
      404,
      'not_found',
    );

    // 9. Delete everything → empty lobby --------------------------------------------------------
    log('9. delete every character of A → the list is empty');
    for (const character of refilled.characters) {
      expectStatus(
        await deleteCharacterRequest(http, a.accessToken, character.id, character.name),
        204,
      );
    }
    const empty = await listCharacters(http, a);
    check(
      empty.characters.length === 0,
      `A: ${empty.characters.length} characters left, expected 0 (${describe(empty.characters)})`,
    );
    check(
      empty.maxCharacters === M1_MAX_CHARACTERS,
      `A: maxCharacters ${empty.maxCharacters} on the empty list, expected ${M1_MAX_CHARACTERS}`,
    );
    log('  A: no characters left (empty lobby)');
  } finally {
    await Promise.all(open.map((client) => client.leaveQuietly()));
  }
}

function track(open: ZoneClient[], client: ZoneClient): ZoneClient {
  open.push(client);
  return client;
}

async function expectCharacterCount(
  http: E2eHttp,
  session: E2eSession,
  count: number,
  when: string,
): Promise<void> {
  const list = await listCharacters(http, session);
  check(
    list.characters.length === count,
    `A: ${list.characters.length} characters ${when}, expected ${count}`,
  );
}

/** Same ids in the same order (the list is oldest first). */
function sameIds(actual: readonly CharacterSummary[], expected: readonly CharacterSummary[]) {
  return actual.length === expected.length && actual.every((c, i) => c.id === expected[i]?.id);
}

function describe(characters: readonly CharacterSummary[]): string {
  return `[${characters.map((c) => c.name).join(', ')}]`;
}
