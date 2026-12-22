/** Account and character steps of the E2E scenario (HTTP API, M1.md §3). */
import {
  API_ROUTES,
  CharacterListResponseSchema,
  CreateCharacterResponseSchema,
  REFRESH_COOKIE_PATH,
  RegisterResponseSchema,
  SessionResponseSchema,
  characterPath,
  type CharacterListResponse,
  type CharacterSummary,
  type DeleteCharacterRequest,
} from '@ronnage/protocol';
import { randomInt } from 'node:crypto';
import { E2eError, check } from './assert';
import { E2E_PASSWORD_ENV, e2eMailSinkUrl, type E2ePlayer } from './config';
import {
  errorCodeOf,
  expectError,
  expectOk,
  refreshCookieOf,
  type E2eHttp,
  type HttpResult,
} from './http';
import type { E2eSession } from './session';
import { ensureVerified } from './verify';

export type { E2eSession } from './session';

/**
 * Asserts the refresh cookie of a login/refresh response (HttpOnly, SameSite=Strict,
 * Path=/api/auth, positive Max-Age) and returns its value.
 */
export function expectRefreshCookie(result: HttpResult, context: string): string {
  const cookie = refreshCookieOf(result);
  check(cookie, `${context}: response sets no refresh cookie`);
  check(cookie.value !== '', `${context}: refresh cookie is empty`);
  check(cookie.attributes.get('httponly') === true, `${context}: refresh cookie is not HttpOnly`);
  const sameSite = cookie.attributes.get('samesite');
  check(
    typeof sameSite === 'string' && sameSite.toLowerCase() === 'strict',
    `${context}: refresh cookie SameSite is ${String(sameSite)}, expected Strict`,
  );
  check(
    cookie.attributes.get('path') === REFRESH_COOKIE_PATH,
    `${context}: refresh cookie Path is ${String(cookie.attributes.get('path'))}, expected ${REFRESH_COOKIE_PATH}`,
  );
  const maxAge = Number(cookie.attributes.get('max-age'));
  check(
    Number.isFinite(maxAge) && maxAge > 0,
    `${context}: refresh cookie has no positive Max-Age`,
  );
  return cookie.value;
}

/** Asserts that a response clears the refresh cookie (empty value or Max-Age=0). */
export function expectClearedRefreshCookie(result: HttpResult, context: string): void {
  const cookie = refreshCookieOf(result);
  check(cookie, `${context}: response does not clear the refresh cookie`);
  const maxAge = cookie.attributes.get('max-age');
  check(
    cookie.value === '' || maxAge === '0',
    `${context}: refresh cookie is not cleared (expected an empty value or Max-Age=0)`,
  );
}

async function login(http: E2eHttp, player: E2ePlayer, password: string): Promise<HttpResult> {
  return http.post(API_ROUTES.login, { json: { email: player.email, password } });
}

function sessionFrom(result: HttpResult, player: E2ePlayer): E2eSession {
  const context = `login ${player.label}`;
  const session = expectOk(result, 200, SessionResponseSchema);
  check(
    session.account.email === player.email,
    `${context}: account e-mail is ${session.account.email}, expected ${player.email}`,
  );
  return {
    accountId: session.account.id,
    email: session.account.email,
    emailVerified: session.account.emailVerified,
    accessToken: session.accessToken,
    refreshCookie: expectRefreshCookie(result, context),
  };
}

/**
 * Logs the player in; registers the account first when it does not exist yet. Login comes
 * first so reruns do not spend the per-IP registration budget (10 per 10 min). When the server
 * requires e-mail verification (M4.1) and the account is unverified, confirms it through the
 * dev mail sink (`ensureVerified`), so the gameplay scenarios can list characters and join.
 */
export async function loginOrRegister(
  http: E2eHttp,
  player: E2ePlayer,
  password: string,
  log: (line: string) => void,
): Promise<E2eSession> {
  const session = await loginOrRegisterUnverified(http, player, password, log);
  return ensureVerified(http, session, player, { sinkUrl: e2eMailSinkUrl(), log });
}

/** `loginOrRegister` without the verification step. */
export async function loginOrRegisterUnverified(
  http: E2eHttp,
  player: E2ePlayer,
  password: string,
  log: (line: string) => void,
): Promise<E2eSession> {
  const first = await login(http, player, password);
  if (first.status === 200) {
    log(`  ${player.label}: logged in (existing account)`);
    return sessionFrom(first, player);
  }
  if (first.status !== 401 || errorCodeOf(first) !== 'invalid_credentials') {
    expectError(first, 401, 'invalid_credentials');
  }

  const registered = await http.post(API_ROUTES.register, {
    json: { email: player.email, password },
  });
  if (registered.status === 409 && errorCodeOf(registered) === 'email_taken') {
    throw new E2eError(
      `login ${player.label}: ${player.email} exists but the password does not match ` +
        `(set ${E2E_PASSWORD_ENV} to the password used when it was created, or start with a fresh database)`,
    );
  }
  const account = expectOk(registered, 201, RegisterResponseSchema);
  check(
    account.account.email === player.email,
    `register ${player.label}: e-mail is ${account.account.email}, expected ${player.email}`,
  );
  log(`  ${player.label}: registered ${player.email}`);
  return sessionFrom(await login(http, player, password), player);
}

/** Returns the account's character, creating the player's fixed character when there is none. */
export async function ensureCharacter(
  http: E2eHttp,
  session: E2eSession,
  player: E2ePlayer,
  log: (line: string) => void,
): Promise<CharacterSummary> {
  const list = expectOk(
    await http.get(API_ROUTES.characters, { bearer: session.accessToken }),
    200,
    CharacterListResponseSchema,
  );
  const existing = list.characters[0];
  if (existing) {
    log(`  ${player.label}: character ${existing.name} (${existing.classId}) exists`);
    return existing;
  }

  const created = await http.post(API_ROUTES.characters, {
    bearer: session.accessToken,
    json: { name: player.characterName, classId: player.classId },
  });
  if (created.status === 409 && errorCodeOf(created) === 'character_name_taken') {
    throw new E2eError(
      `create character ${player.label}: the name ${player.characterName} belongs to another account (stale test data: use a fresh database)`,
    );
  }
  const { character } = expectOk(created, 201, CreateCharacterResponseSchema);
  check(
    character.name === player.characterName && character.classId === player.classId,
    `create character ${player.label}: got ${character.name} (${character.classId}), expected ${player.characterName} (${player.classId})`,
  );
  check(
    character.level === 1,
    `create character ${player.label}: level ${character.level}, expected 1`,
  );
  log(`  ${player.label}: created character ${character.name} (${character.classId})`);
  return character;
}

/** M4.9: letters for generated extra character names (letters only, balance.character.name). */
const EXTRA_NAME_LETTERS = 'abcdefghijklmnopqrstuvwxyz';

/**
 * M4.9: a random letters-only name for an additional E2E character ("Druha" + 8 lowercase
 * letters, 13 characters ≤ the 16-letter limit; never a real name). Pure apart from `random`.
 */
export function extraCharacterName(random: (n: number) => number = randomInt): string {
  let suffix = '';
  for (let i = 0; i < 8; i++) suffix += EXTRA_NAME_LETTERS[random(EXTRA_NAME_LETTERS.length)];
  return `Druha${suffix}`;
}

/** Outcome of `fillCharacterSlots`: the full list (oldest first) and the server's maximum. */
export interface FilledCharacters {
  characters: CharacterSummary[];
  maxCharacters: number;
  /** Characters this run created (0 when the account was already full). */
  created: number;
}

/**
 * M4.9 (docs/milestones/M4.9.md §7, m1 step 3b): creates characters with random letters-only
 * names until the account holds `maxCharacters` (expected `expectedMax`), checking that every
 * creation answers 201, the list grows by one and the first character stays first; then one more
 * `POST` must answer `409 character_limit_reached {max}`. Persistent test accounts are full after
 * a few runs: both branches (creating, already full) pass.
 */
export async function fillCharacterSlots(
  http: E2eHttp,
  session: E2eSession,
  player: E2ePlayer,
  expectedMax: number,
  log: (line: string) => void,
  random: (n: number) => number = randomInt,
): Promise<FilledCharacters> {
  const label = player.label;
  const listNow = async () =>
    expectOk(
      await http.get(API_ROUTES.characters, { bearer: session.accessToken }),
      200,
      CharacterListResponseSchema,
    );
  let list = await listNow();
  check(
    list.maxCharacters === expectedMax,
    `${label}: GET ${API_ROUTES.characters} maxCharacters ${list.maxCharacters}, expected ${expectedMax}`,
  );
  const first = list.characters[0];
  check(first, `${label}: no character to keep first`);
  let created = 0;
  while (list.characters.length < list.maxCharacters) {
    const name = extraCharacterName(random);
    const response = await http.post(API_ROUTES.characters, {
      bearer: session.accessToken,
      json: { name, classId: player.classId },
    });
    if (response.status === 409 && errorCodeOf(response) === 'character_name_taken') continue;
    const { character } = expectOk(response, 201, CreateCharacterResponseSchema);
    const before = list.characters.length;
    list = await listNow();
    check(
      list.characters.length === before + 1,
      `${label}: after creating ${character.name} the list has ${list.characters.length} characters, expected ${before + 1}`,
    );
    check(
      list.characters[0]?.id === first.id,
      `${label}: the first character changed to ${list.characters[0]?.name} after a creation`,
    );
    check(
      list.characters.some((c) => c.id === character.id),
      `${label}: the created character ${character.name} is missing from the list`,
    );
    created += 1;
    log(
      `  ${label}: created character ${character.name} (${list.characters.length}/${list.maxCharacters})`,
    );
  }
  const over = await http.post(API_ROUTES.characters, {
    bearer: session.accessToken,
    json: { name: extraCharacterName(random), classId: player.classId },
  });
  expectError(over, 409, 'character_limit_reached');
  const max = (over.body as { error?: { params?: { max?: unknown } } } | null)?.error?.params?.max;
  check(
    max === list.maxCharacters,
    `${label}: character_limit_reached params.max ${String(max)}, expected ${list.maxCharacters}`,
  );
  return { characters: list.characters, maxCharacters: list.maxCharacters, created };
}

/** M4.11: `GET /api/characters` of the session's account (200, parsed). */
export async function listCharacters(
  http: E2eHttp,
  session: E2eSession,
): Promise<CharacterListResponse> {
  return expectOk(
    await http.get(API_ROUTES.characters, { bearer: session.accessToken }),
    200,
    CharacterListResponseSchema,
  );
}

/**
 * M4.11 (ADR 0042): `DELETE /api/characters/:characterId` with `{confirmName}`. `bearer` null sends
 * no Authorization header (the 401 check). Returns the raw result; the caller asserts the status.
 * No CSRF header: the endpoint is Bearer-authenticated like `POST /api/characters`.
 */
export async function deleteCharacterRequest(
  http: E2eHttp,
  bearer: string | null,
  characterId: string,
  confirmName: string,
): Promise<HttpResult> {
  const body: DeleteCharacterRequest = { confirmName };
  return http.delete(characterPath(characterId), {
    ...(bearer === null ? {} : { bearer }),
    json: body,
  });
}
