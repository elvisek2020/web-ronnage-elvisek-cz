/**
 * M4.1 scenario `verify` (docs/milestones/M4.1.md §10.2): a fresh account is gated until it opens
 * the link from the verification e-mail, which the run reads from the dev mail sink. Needs a
 * server with EMAIL_VERIFICATION_REQUIRED=true (the dev compose stack and `pnpm dev`) and the sink.
 * Pure of console output; `cli.ts` prints. Tokens, links, cookies and the password never appear
 * in messages.
 */
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  extractVerificationToken,
  fetchMessages,
  waitForMessage,
  type SinkMessage,
} from '@ronnage/mail-sink';
import {
  API_ROUTES,
  CreateCharacterResponseSchema,
  ERROR_CODES,
  MeResponseSchema,
  MetaResponseSchema,
  PROTOCOL_VERSION,
  RegisterResponseSchema,
  SessionResponseSchema,
  VERIFY_EMAIL_PATH,
} from '@ronnage/protocol';
import { E2eError, check, describeError, sleep } from './assert';
import { TIMEOUTS, e2eMailSinkUrl, e2ePassword } from './config';
import { E2eHttp, expectError, expectOk, expectStatus } from './http';
import type { E2eOptions } from './m1';
import {
  CONTENT_HASH_PATH,
  otherContentHash,
  parseContentHash,
  postVerifyEmail,
  retryAfterOf,
} from './verify';
import { expectJoinRejected, joinOptions, joinZone, type ZoneClient } from './zone';

/** Letters of the random character-name suffix (letters only, as the name rules require). */
const NAME_LETTERS = 'abcdefghijklmnopqrstuvwxyz';
const CATALOG_FILE = fileURLToPath(new URL('../../../content/i18n/cs.yaml', import.meta.url));

/** Link `<origin>/verify-email#token=<43>` in a message part (token in the fragment). */
const LINK_PATTERN =
  /(https?:\/\/[^\s"'<>]+\/verify-email#token=[A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/;

/**
 * Value of a nested key (e.g. `['email', 'verify', 'subject']`) in the i18n YAML catalog: plain or
 * quoted scalars of block mappings only (enough for the source catalog, no YAML dependency).
 */
export function catalogValue(yaml: string, path: readonly string[]): string | undefined {
  const stack: Array<{ indent: number; key: string }> = [];
  for (const line of yaml.split(/\r?\n/)) {
    const match = /^( *)([A-Za-z0-9_]+):(?:[ \t]+(.*))?$/.exec(line);
    if (!match) continue;
    const indent = match[1]?.length ?? 0;
    while (stack.length > 0 && (stack[stack.length - 1]?.indent ?? 0) >= indent) stack.pop();
    stack.push({ indent, key: match[2] ?? '' });
    const value = match[3]?.trim();
    if (value === undefined || value === '' || stack.length !== path.length) continue;
    if (stack.some((entry, i) => entry.key !== path[i])) continue;
    if (value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replace(/''/g, "'");
    if (value.startsWith('"') && value.endsWith('"')) return JSON.parse(value) as string;
    return value.replace(/\s+#.*$/, '');
  }
  return undefined;
}

function freshVerifyIdentity(): { email: string; characterName: string } {
  let suffix = '';
  for (let i = 0; i < 8; i++) suffix += NAME_LETTERS[randomInt(NAME_LETTERS.length)];
  return {
    email: `e2e-verify-${randomBytes(6).toString('hex')}@ronnage.test`,
    characterName: `Posel${suffix}`,
  };
}

async function sink<T>(what: string, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    throw new E2eError(`${what}: ${describeError(error)}`);
  }
}

/** Step 6: the verification e-mail (multipart/alternative, Czech subject, link in both parts). */
function checkMessage(message: SinkMessage, subject: string, baseUrl: string): string {
  check(
    message.contentType.toLowerCase().startsWith('multipart/alternative'),
    `e-mail: Content-Type ${message.contentType.split(';')[0]}, expected multipart/alternative`,
  );
  check(
    message.subject === subject,
    `e-mail: subject "${message.subject}", expected email.verify.subject "${subject}"`,
  );
  const textLink = LINK_PATTERN.exec(message.text)?.[1];
  check(textLink, 'e-mail: the text part has no /verify-email#token=<43> link');
  const origin = new URL(textLink).origin;
  check(
    origin === new URL(baseUrl).origin,
    `e-mail: link points to ${origin}${VERIFY_EMAIL_PATH}, expected ${new URL(baseUrl).origin} (PUBLIC_BASE_URL of the server)`,
  );
  // The token must ride in the fragment: path and query reach nginx and proxy access logs.
  const parsed = new URL(textLink);
  check(
    parsed.pathname === VERIFY_EMAIL_PATH && parsed.search === '',
    `e-mail: the link carries data outside the URL fragment (path ${parsed.pathname}, expected ${VERIFY_EMAIL_PATH} without a query)`,
  );
  check(message.html.includes(textLink), 'e-mail: the HTML part does not contain the same link');
  check(
    message.html.includes(`href="${textLink}"`),
    'e-mail: the HTML part has no button/link with the href',
  );
  check(
    message.html.includes(`>${textLink}<`),
    'e-mail: the HTML part does not show the link as a plain URL',
  );
  check(
    message.html.includes('color-scheme'),
    'e-mail: the HTML part does not declare color-scheme',
  );
  const token = extractVerificationToken(message.text);
  check(token, 'e-mail: no verification token in the text part');
  return token;
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runVerify(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const password = e2ePassword();
  const sinkUrl = e2eMailSinkUrl();
  const identity = freshVerifyIdentity();
  const subject = catalogValue(readFileSync(CATALOG_FILE, 'utf8'), ['email', 'verify', 'subject']);
  check(subject, `cannot read email.verify.subject from ${CATALOG_FILE}`);
  let zone: ZoneClient | undefined;

  log(`verify: ${baseUrl} (protocol v${PROTOCOL_VERSION}), mail sink ${sinkUrl}`);
  try {
    // 1. Register --------------------------------------------------------------------------
    log('1. meta requires verification, register a fresh account');
    const meta = expectOk(await http.get(API_ROUTES.meta), 200, MetaResponseSchema);
    check(
      meta.emailVerification.required,
      `GET ${API_ROUTES.meta}: emailVerification.required is false; the verify scenario needs EMAIL_VERIFICATION_REQUIRED=true (the dev compose default)`,
    );
    await sink('mail sink', () => fetchMessages(sinkUrl, identity.email));
    const registered = expectOk(
      await http.post(API_ROUTES.register, { json: { email: identity.email, password } }),
      201,
      RegisterResponseSchema,
    );
    check(
      !registered.account.emailVerified,
      'register: account.emailVerified is true, expected false',
    );

    // 2. Login works, but the account is unverified -----------------------------------------
    log('2. login + me: unverified');
    const session = expectOk(
      await http.post(API_ROUTES.login, { json: { email: identity.email, password } }),
      200,
      SessionResponseSchema,
    );
    check(!session.account.emailVerified, 'login: account.emailVerified is true, expected false');
    const bearer = session.accessToken;
    const me = expectOk(await http.get(API_ROUTES.me, { bearer }), 200, MeResponseSchema);
    check(!me.account.emailVerified, `GET ${API_ROUTES.me}: emailVerified true, expected false`);

    // 3. Character routes are gated ---------------------------------------------------------
    log('3. characters: 403 email_not_verified');
    expectError(await http.get(API_ROUTES.characters, { bearer }), 403, 'email_not_verified');
    expectError(
      await http.post(API_ROUTES.characters, {
        bearer,
        json: { name: identity.characterName, classId: meta.classes[0]?.id ?? 'class.warden' },
      }),
      403,
      'email_not_verified',
    );

    // 4. Zone join is gated -----------------------------------------------------------------
    log(`4. zone join rejected with ${ERROR_CODES.email_not_verified.code}`);
    await expectJoinRejected(
      baseUrl,
      'unverified account',
      joinOptions(bearer, randomUUID()),
      ERROR_CODES.email_not_verified.code,
    );

    // 5. The registration send counts in the resend cooldown --------------------------------
    log('5. immediate resend: 429 (registration counted)');
    const early = await http.post(API_ROUTES.resendVerification, { bearer });
    expectError(early, 429, 'rate_limited');
    const retryAfterS = retryAfterOf(early);
    check(
      retryAfterS !== undefined && retryAfterS > 0,
      `POST ${API_ROUTES.resendVerification}: 429 without a positive retryAfterS`,
    );

    // 6. Exactly one e-mail with the link ---------------------------------------------------
    log('6. exactly one e-mail in the sink');
    const message = await sink('verify', () =>
      waitForMessage(sinkUrl, identity.email, { timeoutMs: TIMEOUTS.mail }),
    );
    const all = await sink('mail sink', () => fetchMessages(sinkUrl, identity.email));
    check(all.length === 1, `mail sink: ${all.length} e-mails for the new account, expected 1`);
    const token = checkMessage(message, subject, baseUrl);

    // 7. Invalid tokens and no GET verification ---------------------------------------------
    log('7. malformed token → 400, GET verify-email → 404');
    expectError(
      await http.post(API_ROUTES.verifyEmail, { json: { token: 'x' } }),
      400,
      'verification_token_invalid',
    );
    // No token in the URL: a query string would land in the nginx access log.
    const viaGet = await http.get(API_ROUTES.verifyEmail);
    check(
      viaGet.status === 404,
      `GET ${API_ROUTES.verifyEmail}: ${viaGet.status}, expected 404 (no verification by GET)`,
    );

    // 8. Verify, then again ------------------------------------------------------------------
    log('8. verify → verified, again → already_verified');
    const first = await postVerifyEmail(http, token);
    check(first === 'verified', `POST ${API_ROUTES.verifyEmail}: ${first}, expected verified`);
    const second = await postVerifyEmail(http, token);
    check(
      second === 'already_verified',
      `POST ${API_ROUTES.verifyEmail} again: ${second}, expected already_verified`,
    );

    // 9. Verified: me says so, resend sends nothing ------------------------------------------
    log('9. me: verified; resend → 204 without an e-mail');
    const after = expectOk(await http.get(API_ROUTES.me, { bearer }), 200, MeResponseSchema);
    check(after.account.emailVerified, `GET ${API_ROUTES.me}: emailVerified false after verifying`);
    expectStatus(await http.post(API_ROUTES.resendVerification, { bearer }), 204);
    await sleep(TIMEOUTS.noMail);
    const finalMessages = await sink('mail sink', () => fetchMessages(sinkUrl, identity.email));
    check(
      finalMessages.length === 1,
      `mail sink: ${finalMessages.length} e-mails after resending for a verified account, expected 1`,
    );

    // 10. Play ---------------------------------------------------------------------------------
    log('10. create a character, join the zone, leave');
    const { character } = expectOk(
      await http.post(API_ROUTES.characters, {
        bearer,
        json: { name: identity.characterName, classId: meta.classes[0]?.id ?? 'class.warden' },
      }),
      201,
      CreateCharacterResponseSchema,
    );
    zone = await joinZone(baseUrl, 'V', joinOptions(bearer, character.id));
    const ready = await zone.ready();
    check(
      ready.welcome.zone.id === character.zoneId,
      `V: welcome.zone.id ${ready.welcome.zone.id}, expected ${character.zoneId}`,
    );
    await zone.leave();
    log(`  ${character.name} joined as entity #${ready.self} and left`);

    // 11. Content hash (M6): the client of this entry may join, one with other content may not ----
    const contentHash = parseContentHash(await http.get(CONTENT_HASH_PATH));
    if (contentHash === null) {
      log(`11. skipped: no ${CONTENT_HASH_PATH} under Vite dev (only a built client has it)`);
      return;
    }
    log(
      `11. join with the hash of ${CONTENT_HASH_PATH}: accepted, with another one: ` +
        `${ERROR_CODES.outdated_client.code}`,
    );
    zone = await joinZone(baseUrl, 'V (content hash)', {
      ...joinOptions(bearer, character.id),
      contentHash,
    });
    await zone.ready();
    await zone.leave();
    await expectJoinRejected(
      baseUrl,
      'client with other content',
      { ...joinOptions(bearer, character.id), contentHash: otherContentHash(contentHash) },
      ERROR_CODES.outdated_client.code,
    );
  } finally {
    await zone?.leaveQuietly();
  }
}
