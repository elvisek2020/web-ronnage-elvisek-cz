/**
 * P1 scenario `reset` (docs/milestones/P1.md §10, ADR 0018): a fresh, unverified account forgets
 * its password, reads the one-time link from the dev mail sink and sets a new one through the real
 * `POST /api/auth/password-reset/confirm`. Checks: no account enumeration (always 204, nothing sent
 * for unknown addresses), silent per-account cooldown, one-time token, every refresh session
 * revoked, the old password rejected, the account verified by the link.
 * Pure of console output; `cli.ts` prints. Tokens, links, cookies and passwords never appear in
 * messages.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { extractPasswordResetToken, fetchMessages, type SinkMessage } from '@ronnage/mail-sink';
import {
  API_ROUTES,
  AUTH_LIMITS,
  CharacterListResponseSchema,
  HttpErrorBodySchema,
  MetaResponseSchema,
  PROTOCOL_VERSION,
  RESET_PASSWORD_PATH,
  RegisterResponseSchema,
  SessionResponseSchema,
} from '@ronnage/protocol';
import { E2eError, check, describeError, sleep } from './assert';
import { TIMEOUTS, e2eMailSinkUrl, e2ePassword } from './config';
import { expectRefreshCookie } from './api';
import { E2eHttp, expectError, expectOk, expectStatus, type HttpResult } from './http';
import type { E2eOptions } from './m1';
import { catalogValue } from './verify-scenario';

const CATALOG_FILE = fileURLToPath(new URL('../../../content/i18n/cs.yaml', import.meta.url));

/** Link `<origin>/reset-password#token=<43>` in a message part (token in the fragment). */
const RESET_LINK_PATTERN =
  /(https?:\/\/[^\s"'<>]+\/reset-password#token=[A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/;

/** Poll interval of the sink (ms). */
const SINK_POLL_MS = 200;

/** A generated password for this run only (never printed; 30+ characters, passes the policy). */
export function generatedPassword(): string {
  return `e2e-reset-${randomBytes(18).toString('base64url')}`;
}

/** Fresh addresses on the reserved `.test` domain (the second one never gets an account). */
export function freshResetIdentity(): { email: string; nobody: string } {
  return {
    email: `e2e-reset-${randomBytes(6).toString('hex')}@ronnage.test`,
    nobody: `e2e-nobody-${randomBytes(6).toString('hex')}@ronnage.test`,
  };
}

async function sink<T>(what: string, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    throw new E2eError(`${what}: ${describeError(error)}`);
  }
}

/** Messages for `email` with the given subject, newest first. */
async function messagesWithSubject(
  sinkUrl: string,
  email: string,
  subject: string,
): Promise<SinkMessage[]> {
  const all = await sink('mail sink', () => fetchMessages(sinkUrl, email));
  return all.filter((message) => message.subject === subject);
}

/**
 * Polls the sink for up to `ms` for a message with `subject` newer than `afterId`; undefined when
 * none came.
 */
async function pollSubject(
  sinkUrl: string,
  email: string,
  subject: string,
  afterId: number,
  ms: number,
): Promise<SinkMessage | undefined> {
  const deadline = Date.now() + ms;
  for (;;) {
    const newest = (await messagesWithSubject(sinkUrl, email, subject))[0];
    if (newest !== undefined && newest.id > afterId) return newest;
    if (Date.now() >= deadline) return undefined;
    await sleep(SINK_POLL_MS);
  }
}

/** Step 4: the reset e-mail (multipart/alternative, catalog subject, same link in both parts). */
export function checkResetMessage(message: SinkMessage, subject: string, baseUrl: string): string {
  check(
    message.contentType.toLowerCase().startsWith('multipart/alternative'),
    `reset e-mail: Content-Type ${message.contentType.split(';')[0]}, expected multipart/alternative`,
  );
  check(
    message.subject === subject,
    `reset e-mail: subject "${message.subject}", expected email.reset.subject "${subject}"`,
  );
  const textLink = RESET_LINK_PATTERN.exec(message.text)?.[1];
  check(textLink, `reset e-mail: the text part has no ${RESET_PASSWORD_PATH}#token=<43> link`);
  const parsed = new URL(textLink);
  const expectedOrigin = new URL(baseUrl).origin;
  check(
    parsed.origin === expectedOrigin,
    `reset e-mail: link points to ${parsed.origin}${RESET_PASSWORD_PATH}, expected ${expectedOrigin} (PUBLIC_BASE_URL of the server)`,
  );
  // The token must ride in the fragment: path and query reach nginx and proxy access logs.
  check(
    parsed.pathname === RESET_PASSWORD_PATH && parsed.search === '',
    `reset e-mail: the link carries data outside the URL fragment (path ${parsed.pathname}, expected ${RESET_PASSWORD_PATH} without a query)`,
  );
  check(
    message.html.includes(`href="${textLink}"`),
    'reset e-mail: the HTML part has no button/link with the same href',
  );
  check(
    message.html.includes(`>${textLink}<`),
    'reset e-mail: the HTML part does not show the link as a plain URL',
  );
  check(
    message.html.includes('color-scheme'),
    'reset e-mail: the HTML part does not declare color-scheme',
  );
  const token = extractPasswordResetToken(message.text);
  check(token, 'reset e-mail: no reset token in the text part');
  return token;
}

/** Asserts `400 password_too_short` with `params.min` equal to the protocol minimum. */
function expectTooShort(result: HttpResult): void {
  expectError(result, 400, 'password_too_short');
  const parsed = HttpErrorBodySchema.safeParse(result.body);
  const min = parsed.success ? parsed.data.error.params?.min : undefined;
  check(
    Number(min) === AUTH_LIMITS.passwordMinLength,
    `POST ${API_ROUTES.passwordResetConfirm}: password_too_short params.min ${String(min)}, expected ${AUTH_LIMITS.passwordMinLength}`,
  );
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runReset(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const password = e2ePassword();
  const newPassword = generatedPassword();
  const sinkUrl = e2eMailSinkUrl();
  const identity = freshResetIdentity();
  const subject = catalogValue(readFileSync(CATALOG_FILE, 'utf8'), ['email', 'reset', 'subject']);
  check(subject, `cannot read email.reset.subject from ${CATALOG_FILE}`);

  log(`reset: ${baseUrl} (protocol v${PROTOCOL_VERSION}), mail sink ${sinkUrl}`);

  // 1. The server offers the reset ---------------------------------------------------------
  log('1. meta: passwordReset.enabled');
  const meta = expectOk(await http.get(API_ROUTES.meta), 200, MetaResponseSchema);
  check(
    meta.passwordReset.enabled,
    `GET ${API_ROUTES.meta}: passwordReset.enabled is false; the reset scenario needs a server that can send e-mails (SMTP_HOST pointing at the dev mail sink)`,
  );
  await sink('mail sink', () => fetchMessages(sinkUrl, identity.email));

  // 2. Fresh unverified account, logged in (refresh cookie A) -------------------------------
  log('2. register + login a fresh unverified account');
  const registered = expectOk(
    await http.post(API_ROUTES.register, { json: { email: identity.email, password } }),
    201,
    RegisterResponseSchema,
  );
  check(
    !registered.account.emailVerified,
    'register: account.emailVerified is true, expected false',
  );
  const loginResult = await http.post(API_ROUTES.login, {
    json: { email: identity.email, password },
  });
  const session = expectOk(loginResult, 200, SessionResponseSchema);
  check(!session.account.emailVerified, 'login: account.emailVerified is true, expected false');
  const cookieA = expectRefreshCookie(loginResult, 'login');

  // 3. No enumeration, strict body ------------------------------------------------------------
  log('3. unknown and malformed addresses → 204 without an e-mail; bad bodies → 400');
  expectStatus(
    await http.post(API_ROUTES.passwordResetRequest, { json: { email: identity.nobody } }),
    204,
  );
  expectStatus(await http.post(API_ROUTES.passwordResetRequest, { json: { email: 'x' } }), 204);
  expectError(
    await http.post(API_ROUTES.passwordResetRequest, { json: {} }),
    400,
    'invalid_request',
  );
  expectError(
    await http.post(API_ROUTES.passwordResetRequest, {
      json: { email: identity.email, extra: 1 },
    }),
    400,
    'invalid_request',
  );
  await sleep(TIMEOUTS.noMail);
  const forNobody = await sink('mail sink', () => fetchMessages(sinkUrl, identity.nobody));
  check(
    forNobody.length === 0,
    `mail sink: ${forNobody.length} e-mails for an address without an account, expected 0`,
  );
  check(
    (await messagesWithSubject(sinkUrl, identity.email, subject)).length === 0,
    'mail sink: a reset e-mail arrived although only invalid requests were sent for the account',
  );

  // 4. The real request ------------------------------------------------------------------------
  log('4. request for the account → 204 and one reset e-mail');
  expectStatus(
    await http.post(API_ROUTES.passwordResetRequest, { json: { email: identity.email } }),
    204,
  );
  const message = await pollSubject(sinkUrl, identity.email, subject, 0, TIMEOUTS.mail);
  check(message, `mail sink: no reset e-mail for the account within ${TIMEOUTS.mail} ms`);
  const token = checkResetMessage(message, subject, baseUrl);

  // 5. Silent per-account cooldown -----------------------------------------------------------
  log('5. second request right away → 204 without a new e-mail (cooldown)');
  expectStatus(
    await http.post(API_ROUTES.passwordResetRequest, { json: { email: identity.email } }),
    204,
  );
  const extra = await pollSubject(sinkUrl, identity.email, subject, message.id, TIMEOUTS.noMail);
  check(extra === undefined, 'mail sink: a second reset e-mail arrived inside the cooldown');

  // 6. Invalid confirms ------------------------------------------------------------------------
  log('6. malformed token → 400, GET confirm → 404, short password → 400 password_too_short');
  expectError(
    await http.post(API_ROUTES.passwordResetConfirm, {
      json: { token: 'x', password: newPassword },
    }),
    400,
    'reset_token_invalid',
  );
  const viaGet = await http.get(API_ROUTES.passwordResetConfirm);
  check(
    viaGet.status === 404,
    `GET ${API_ROUTES.passwordResetConfirm}: ${viaGet.status}, expected 404 (no reset by GET)`,
  );
  expectTooShort(
    await http.post(API_ROUTES.passwordResetConfirm, {
      json: { token, password: newPassword.slice(0, 5) },
    }),
  );

  // 7. Confirm once ---------------------------------------------------------------------------
  log('7. confirm → 204, again → 400 reset_token_invalid');
  expectStatus(
    await http.post(API_ROUTES.passwordResetConfirm, { json: { token, password: newPassword } }),
    204,
  );
  expectError(
    await http.post(API_ROUTES.passwordResetConfirm, { json: { token, password: newPassword } }),
    400,
    'reset_token_invalid',
  );

  // 8. Sessions revoked, old password gone, account verified ---------------------------------
  log('8. old refresh cookie → 401, old password → 401, new password → 200 and verified');
  expectError(
    await http.post(API_ROUTES.refresh, { refreshCookie: cookieA, csrf: true }),
    401,
    'session_expired',
  );
  expectError(
    await http.post(API_ROUTES.login, { json: { email: identity.email, password } }),
    401,
    'invalid_credentials',
  );
  const after = expectOk(
    await http.post(API_ROUTES.login, { json: { email: identity.email, password: newPassword } }),
    200,
    SessionResponseSchema,
  );
  check(
    after.account.emailVerified,
    'login after the reset: account.emailVerified is false, expected true (the link proves the address)',
  );
  expectOk(
    await http.get(API_ROUTES.characters, { bearer: after.accessToken }),
    200,
    CharacterListResponseSchema,
  );
  log('  password changed, sessions revoked, account verified');
}
