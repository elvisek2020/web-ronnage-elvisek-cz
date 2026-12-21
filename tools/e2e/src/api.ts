/** Account and character steps of the E2E scenario (HTTP API, M1.md §3). */
import {
  API_ROUTES,
  CharacterListResponseSchema,
  CreateCharacterResponseSchema,
  REFRESH_COOKIE_PATH,
  RegisterResponseSchema,
  SessionResponseSchema,
  type CharacterSummary,
} from '@ronnage/protocol';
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
