/**
 * G1 (ADR 0098, docs/milestones/G1.md §3): a guest at the API, from the first button to the account of a player, on in-memory repositories
 * with a manual clock and the recording mailer.
 */
import { randomUUID } from 'node:crypto';
import {
  API_ROUTES,
  characterNamePath,
  CharacterListResponseSchema,
  GuestAccountResponseSchema,
  GuestResponseSchema,
  httpErrorBody,
  MeResponseSchema,
  MetaResponseSchema,
  NameCharacterResponseSchema,
  SessionResponseSchema,
} from '@ronnage/protocol';
import { guestNamesOf } from '@ronnage/shared';
import { pino } from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CharacterDeletionGate } from '../src/characters/presence-gate';
import type { ApiDeps } from '../src/http/types';
import {
  type ApiHarness,
  type ApiResponse,
  counterValue,
  createApiHarness,
  fakePasswordHasher,
  httpTestContent,
  refreshCookieValue,
  request,
  type RequestOptions,
  type RunningApi,
  startApiServer,
  testEmail,
  testPassword,
} from './support-http';
import { TEST_GUESTS } from './support-guests';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const CLASS = { classId: 'class.warden' };
const GIVEN = guestNamesOf(TEST_GUESTS);

const running: RunningApi[] = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((api) => api.close()));
});

type Overrides = NonNullable<Parameters<typeof createApiHarness>[0]> & {
  patch?: Partial<ApiDeps>;
};

async function start({ patch, ...overrides }: Overrides = {}) {
  const lines: string[] = [];
  const harness = createApiHarness({
    passwords: fakePasswordHasher(),
    emailVerification: { required: true },
    content: { ...httpTestContent(), guests: TEST_GUESTS },
    ...overrides,
  });
  const logger = pino({ level: 'trace' }, { write: (line: string) => void lines.push(line) });
  const { characterGate } = patch ?? {};
  const api = await startApiServer(
    { ...harness.deps, logger, ...patch },
    characterGate ? { characterGate } : {},
  );
  running.push(api);
  const call = (method: string, path: string, options: RequestOptions = {}) =>
    request(api.baseUrl, method, path, { ip: '198.51.100.60', ...options });
  const play = (options: RequestOptions = {}) =>
    call('POST', API_ROUTES.guest, { csrf: true, body: CLASS, ...options });
  return { harness, lines, call, play };
}
type Env = Awaited<ReturnType<typeof start>>;

async function newGuest(env: Env, options: RequestOptions = {}) {
  const answer = await env.play(options);
  expect(answer.status).toBe(201);
  const body = GuestResponseSchema.parse(answer.body);
  const key = refreshCookieValue(answer) ?? '';
  return { bearer: body.accessToken, id: body.account.id, character: body.character, key };
}

const credentials = () => ({ email: testEmail('guest'), password: testPassword() });
const ask = (env: Env, bearer: string, body: object = credentials(), ip?: string) =>
  env.call('POST', API_ROUTES.guestAccount, { bearer, body, ...(ip ? { ip } : {}) });
const resend = (env: Env, bearer: string) =>
  env.call('POST', API_ROUTES.resendVerification, { bearer });

function tokenOf(harness: ApiHarness, email: string): string {
  const mail = harness.mailer.sent.findLast(({ to }) => to === email);
  if (!mail) throw new Error('no mail to the address');
  return new URLSearchParams(new URL(mail.actionUrl).hash.slice(1)).get('token') ?? '';
}
const click = (env: Env, token: string) =>
  env.call('POST', API_ROUTES.verifyEmail, { body: { token }, ip: '203.0.113.9' });

async function listOf(env: Env, bearer: string) {
  const answer = await env.call('GET', API_ROUTES.characters, { bearer });
  return CharacterListResponseSchema.parse(answer.body);
}
const errorOf = ({ status, body }: ApiResponse) => ({ status, body });

describe('POST /api/guest', () => {
  it('answers like a login, with a character under a given name, and mails nobody', async () => {
    const env = await start();
    const meta = await env.call('GET', API_ROUTES.meta);
    expect(MetaResponseSchema.parse(meta.body).guests).toEqual({ open: true });

    const answer = await env.play();
    const { account, character, accessToken } = GuestResponseSchema.parse(answer.body);
    expect(account).toEqual({ id: account.id, email: '', emailVerified: false, guest: true });
    expect(character).toMatchObject({ classId: 'class.warden', level: 1, nameGiven: true });
    expect(GIVEN.has(character.name)).toBe(true);
    expect(answer.cookies.join()).toMatch(/HttpOnly.*SameSite=Strict/);

    const list = await listOf(env, accessToken);
    expect(list).toMatchObject({ characters: [character], maxCharacters: 1 });
    const renewed = await env.call('POST', API_ROUTES.refresh, {
      csrf: true,
      refreshCookie: refreshCookieValue(answer) ?? '',
    });
    expect(SessionResponseSchema.parse(renewed.body).account).toEqual(account);
    expect(env.harness.mailer.sent).toEqual([]);
    expect(await counterValue(env.harness.metrics, 'guestStarts', { result: 'ok' })).toBe(1);
    // Nobody has registered.
    expect(await counterValue(env.harness.metrics, 'newcomerFunnel')).toBe(0);
  });

  it('gives everybody a name of his own, up to as many as are kept', async () => {
    const env = await start();
    const names = new Set<string>();
    for (let i = 0; i < TEST_GUESTS.kept_max; i++) {
      names.add((await newGuest(env)).character.name);
    }
    expect(names.size).toBe(TEST_GUESTS.kept_max);
    expect(errorOf(await env.play())).toEqual({ status: 429, body: httpErrorBody('guest_limit') });
    expect(await counterValue(env.harness.metrics, 'guestStarts', { result: 'kept' })).toBe(1);
    const { values } = await env.harness.metrics.guestsKept.get();
    expect(values[0]?.value).toBe(TEST_GUESTS.kept_max);
  });

  it('refuses what is wrong before anything is stored', async () => {
    const env = await start();
    const answers = [
      [await env.play({ csrf: false }), 'csrf_failed'],
      [await env.play({ body: {} }), 'invalid_request'],
      [await env.play({ body: { ...CLASS, name: 'Bořivoj' } }), 'invalid_request'],
      [await env.play({ body: { classId: 'class.nobody' } }), 'class_unknown'],
      [await env.play({ body: { ...CLASS, appearance: { wings: 'x' } } }), 'appearance_invalid'],
    ] as const;
    for (const [answer, error] of answers) {
      expect(answer.body).toMatchObject({ error: { code: error } });
      expect(answer.cookies).toEqual([]);
    }
    expect(await env.harness.guests.countKept()).toBe(0);
    expect(await counterValue(env.harness.metrics, 'guestStarts', { result: 'invalid' })).toBe(5);
  });

  it('is closed by the staff, by configuration and without the content', async () => {
    const env = await start();
    await env.harness.door.setOpen(false, 'gm:test', new Date());
    const closed = { status: 403, body: httpErrorBody('guest_closed') };
    expect(errorOf(await env.play())).toEqual(closed);
    const meta = await env.call('GET', API_ROUTES.meta);
    expect(MetaResponseSchema.parse(meta.body).guests).toEqual({ open: false });

    const nobodyNew = await start({ guests: { perDay: 0 } });
    expect(errorOf(await nobodyNew.play())).toEqual(closed);
    const without = [
      await start({ guests: { max: 0 } }),
      await start({ content: httpTestContent() }),
    ];
    for (const other of without) {
      expect(errorOf(await other.play())).toEqual(closed);
      const { body } = await other.call('GET', API_ROUTES.meta);
      expect(body).not.toHaveProperty('guests');
    }
  });

  it('lets in so many a day together', async () => {
    const env = await start({ guests: { perDay: 2 } });
    await newGuest(env);
    env.harness.clock.advance(DAY_MS / 2);
    await newGuest(env);
    expect(errorOf(await env.play())).toEqual({ status: 429, body: httpErrorBody('guest_limit') });
    env.harness.clock.advance(DAY_MS / 2);
    await newGuest(env);
  });

  it('lets in so many from one address, counts only who got in, and an IPv6 line as one', async () => {
    const env = await start({ rateLimits: { guestPerIp: { max: 2, windowS: 86_400 } } });
    for (let i = 0; i < 3; i++) await env.play({ body: { classId: 'class.nobody' } });
    await newGuest(env, { ip: '2001:db8:7:1::1' });
    await newGuest(env, { ip: '2001:db8:7:2::1' });
    const refused = await env.play({ ip: '2001:db8:7:3::1' });
    expect(refused.status).toBe(429);
    expect(refused.body).toEqual(httpErrorBody('rate_limited', { retryAfterS: 86_400 }));
    await newGuest(env);
    expect(await counterValue(env.harness.metrics, 'guestStarts', { result: 'address' })).toBe(1);
  });

  it('gives the hit back when the database is away', async () => {
    const env = await start({ rateLimits: { guestPerIp: { max: 1, windowS: 86_400 } } });
    env.harness.guests.failing = true;
    expect((await env.play()).status).toBe(500);
    env.harness.guests.failing = false;
    await newGuest(env);
    expect(await counterValue(env.harness.metrics, 'guestStarts', { result: 'error' })).toBe(1);
  });

  it('takes another name when somebody got the first one meanwhile', async () => {
    const env = await start();
    const create = vi.spyOn(env.harness.guests, 'create');
    create.mockResolvedValueOnce({ ok: false, reason: 'name_taken' });
    await newGuest(env);
    const names = create.mock.calls.map(([input]) => input.character.name);
    expect(new Set(names).size).toBe(2);
  });
});

describe('POST /api/guest/account', () => {
  it('the click makes the same account one of a player, wherever it happens', async () => {
    const env = await start();
    const { harness } = env;
    const { bearer, id, character, key } = await newGuest(env);
    const own = credentials();
    const asked = await ask(env, bearer, own);
    expect(asked.status).toBe(202);
    const waiting = { id, email: '', emailVerified: false, guest: true, pendingEmail: own.email };
    expect(GuestAccountResponseSchema.parse(asked.body).account).toEqual(waiting);
    const me = await env.call('GET', API_ROUTES.me, { bearer });
    expect(MeResponseSchema.parse(me.body).account).toEqual(waiting);
    const renew = (refreshCookie: string) =>
      env.call('POST', API_ROUTES.refresh, { refreshCookie, csrf: true });
    expect(SessionResponseSchema.parse((await renew(key)).body).account).toEqual(waiting);
    // Until then he is a guest, and nobody can sign in.
    const login = () => env.call('POST', API_ROUTES.login, { body: own });
    expect((await login()).status).toBe(401);

    const link = tokenOf(harness, own.email);
    expect(errorOf(await click(env, link))).toEqual({ status: 200, body: { status: 'verified' } });
    expect((await click(env, link)).body).toEqual({ status: 'already_verified' });

    // Even the access token he plays with says it now.
    const player = { id, email: own.email, emailVerified: true };
    const after = await env.call('GET', API_ROUTES.me, { bearer });
    expect(MeResponseSchema.parse(after.body).account).toEqual(player);
    expect(await listOf(env, bearer)).toMatchObject({ characters: [character] });
    expect(SessionResponseSchema.parse((await login()).body).account).toEqual(player);
    const rotated = await renew(key);
    expect(rotated.status).toBe(200);
    expect(refreshCookieValue(rotated)).not.toBe(key);

    const { metrics } = harness;
    for (const step of ['account_created', 'email_verified', 'character_created']) {
      expect([step, await counterValue(metrics, 'newcomerFunnel', { step })]).toEqual([step, 1]);
    }
    for (const step of ['asked', 'turned']) {
      expect([step, await counterValue(metrics, 'guestAccounts', { step })]).toEqual([step, 1]);
    }
    expect(errorOf(await ask(env, bearer))).toEqual({
      status: 409,
      body: httpErrorBody('not_a_guest'),
    });
  });

  it('never writes an address, a token, a key or a password into the log', async () => {
    const env = await start();
    const { bearer, key, id } = await newGuest(env);
    const own = credentials();
    await ask(env, bearer, own);
    env.harness.clock.advance(MINUTE_MS);
    await resend(env, bearer);
    const link = tokenOf(env.harness, own.email);
    env.harness.guests.failing = true;
    expect((await ask(env, bearer, credentials())).status).toBe(429);
    env.harness.clock.advance(MINUTE_MS);
    expect((await ask(env, bearer, own)).status).toBe(500);
    env.harness.guests.failing = false;
    await click(env, link);
    const log = env.lines.join('\n');
    expect(log).toContain(id);
    for (const secret of [own.email, own.password, link, key, bearer, 'guest.invalid']) {
      expect(log.includes(secret)).toBe(false);
    }
  });

  it('an address with an account is refused and costs no mail', async () => {
    const env = await start();
    const taken = credentials();
    await env.call('POST', API_ROUTES.register, { body: taken });
    const sent = env.harness.mailer.sent.length;
    const { bearer } = await newGuest(env);
    const refused = { status: 409, body: httpErrorBody('email_taken') };
    expect(errorOf(await ask(env, bearer, taken))).toEqual(refused);
    expect((await ask(env, bearer)).status).toBe(202);
    expect(env.harness.mailer.sent).toHaveLength(sent + 1);
    expect(await counterValue(env.harness.metrics, 'guestAccounts', { step: 'taken' })).toBe(1);
  });

  it('somebody who confirmed the address first keeps it, and the guest plays on', async () => {
    const env = await start();
    const { bearer, id } = await newGuest(env);
    const own = credentials();
    await ask(env, bearer, own);
    await env.call('POST', API_ROUTES.register, { body: own });
    env.harness.clock.advance(MINUTE_MS);
    const link = env.harness.mailer.sent.find(({ to }) => to === own.email);
    const token = new URL(link?.actionUrl ?? '').hash.replace('#token=', '');
    const refused = { status: 409, body: httpErrorBody('email_taken') };
    expect(errorOf(await click(env, token))).toEqual(refused);
    const me = await env.call('GET', API_ROUTES.me, { bearer });
    expect(me.body).toMatchObject({ account: { id, guest: true } });
    expect(await counterValue(env.harness.metrics, 'emailVerifications', { result: 'taken' })).toBe(
      1,
    );
  });

  it('checks the credentials like a registration', async () => {
    const env = await start();
    const { bearer } = await newGuest(env);
    const { email, password } = credentials();
    const code = async (body: object) => (await ask(env, bearer, body)).body;
    expect(await code({ email: 'x', password })).toMatchObject({
      error: { code: 'email_invalid' },
    });
    expect(await code({ email, password: 'x' })).toMatchObject({
      error: { code: 'password_too_short' },
    });
    expect(await code({ email })).toEqual(httpErrorBody('invalid_request'));
    expect(env.harness.mailer.sent).toEqual([]);
  });

  it('a typing mistake: the next address after a minute, the older link is dead', async () => {
    const env = await start();
    const { bearer, id } = await newGuest(env);
    const wrong = credentials();
    const right = credentials();
    await ask(env, bearer, wrong);
    const early = await ask(env, bearer, right);
    expect(early.body).toEqual(httpErrorBody('rate_limited', { retryAfterS: 60 }));
    env.harness.clock.advance(MINUTE_MS);
    expect((await ask(env, bearer, right)).status).toBe(202);
    expect((await click(env, tokenOf(env.harness, wrong.email))).status).toBe(400);
    expect((await click(env, tokenOf(env.harness, right.email))).status).toBe(200);
    expect(await env.harness.accounts.findById(id)).toMatchObject({ email: right.email });
  });

  it('many guests who name one address send it five mails a day together', async () => {
    const env = await start({
      content: { ...httpTestContent(), guests: { ...TEST_GUESTS, kept_max: 9 } },
    });
    const { email } = credentials();
    let accepted = 0;
    for (let i = 0; i < 8; i++) {
      const { bearer } = await newGuest(env);
      const body = { email, password: testPassword() };
      const answer = await ask(env, bearer, body, `203.0.113.${i + 20}`);
      if (answer.status === 202) accepted += 1;
      else expect(answer.status).toBe(429);
      // Not even two in one minute.
      if (i === 0) {
        const { bearer: other } = await newGuest(env);
        expect((await ask(env, other, body)).status).toBe(429);
      }
      env.harness.clock.advance(MINUTE_MS);
    }
    expect(accepted).toBe(5);
    expect(env.harness.mailer.sent.filter(({ to }) => to === email)).toHaveLength(5);
  });

  it('two guests name one address: each mail says whose account it confirms', async () => {
    const env = await start();
    const owner = await newGuest(env);
    const stranger = await newGuest(env);
    const { email } = credentials();
    const mails = () => env.harness.mailer.sent.filter(({ to }) => to === email);
    for (const { bearer } of [owner, stranger, owner]) {
      expect((await ask(env, bearer, { email, password: testPassword() })).status).toBe(202);
      env.harness.clock.advance(MINUTE_MS);
    }
    expect((await resend(env, stranger.bearer)).status).toBe(204);
    expect(mails().map(({ text }) => text.split(' ')[0])).toEqual(
      [owner, stranger, owner, stranger].map(({ character }) => character.name),
    );
  });

  it('shares the limit of registrations of an address', async () => {
    const env = await start({ rateLimits: { registerPerIp: { max: 1, windowS: 600 } } });
    const { bearer } = await newGuest(env);
    await env.call('POST', API_ROUTES.register, { body: credentials() });
    expect((await ask(env, bearer)).status).toBe(429);
  });

  it('without the verification of e-mails he is a player at once', async () => {
    const env = await start({ emailVerification: { required: false } });
    const { bearer, id } = await newGuest(env);
    const own = credentials();
    const answer = await ask(env, bearer, own);
    expect(answer.status).toBe(202);
    const account = { id, email: own.email, emailVerified: true };
    expect(GuestAccountResponseSchema.parse(answer.body).account).toEqual(account);
    expect(env.harness.mailer.sent).toEqual([]);
    expect((await env.call('POST', API_ROUTES.login, { body: own })).status).toBe(200);
    const other = await newGuest(env);
    expect((await ask(env, other.bearer, own)).status).toBe(409);
  });
});

describe('the link of a guest once more', () => {
  it('goes to the same address, the older one dies; without a claim the form has to open', async () => {
    const env = await start();
    const { bearer, id } = await newGuest(env);
    const gone = { status: 410, body: httpErrorBody('verification_token_expired') };
    expect(errorOf(await resend(env, bearer))).toEqual(gone);
    const own = credentials();
    await ask(env, bearer, own);
    const first = tokenOf(env.harness, own.email);
    expect((await resend(env, bearer)).body).toEqual(
      httpErrorBody('rate_limited', { retryAfterS: 60 }),
    );
    env.harness.clock.advance(MINUTE_MS);
    expect((await resend(env, bearer)).status).toBe(204);
    expect((await click(env, first)).status).toBe(400);

    env.harness.clock.advance(DAY_MS);
    expect((await click(env, tokenOf(env.harness, own.email))).status).toBe(410);
    const { token: fresh } = await env.harness.deps.tokens.issue(id, 0);
    expect(errorOf(await resend(env, fresh))).toEqual(gone);
    const me = await env.call('GET', API_ROUTES.me, { bearer: fresh });
    expect(me.body).toEqual({ account: { id, email: '', emailVerified: false, guest: true } });
  });
});

describe('POST /api/characters/:characterId/name', () => {
  /** A player who came as a guest. */
  async function turned(env: Env) {
    const guest = await newGuest(env);
    await env.harness.guests.turn(
      guest.id,
      { email: testEmail('turned'), passwordHash: 'x' },
      new Date(env.harness.clock.now()),
    );
    return guest;
  }
  const choose = (env: Env, bearer: string, characterId: string, name: string) =>
    env.call('POST', characterNamePath(characterId), { bearer, body: { name } });

  it('gives him his own name, once', async () => {
    const env = await start();
    const { bearer, character } = await turned(env);
    expect((await listOf(env, bearer)).characters[0]).toMatchObject({ nameGiven: true });
    const answer = await choose(env, bearer, character.id, ' bořivoj ');
    expect(answer.status).toBe(200);
    const { character: named } = NameCharacterResponseSchema.parse(answer.body);
    const { nameGiven: _, ...kept } = character;
    expect(named).toEqual({ ...kept, name: 'Bořivoj' });
    expect((await listOf(env, bearer)).characters).toMatchObject([{ name: 'Bořivoj' }]);
    // The next guest may get the old name: the log says who had it before.
    const lines = env.lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(lines).toContainEqual(
      expect.objectContaining({ characterId: character.id, given: character.name }),
    );
    const again = { status: 409, body: httpErrorBody('name_already_chosen') };
    expect(errorOf(await choose(env, bearer, character.id, 'Vladan'))).toEqual(again);
  });

  it('keeps to the rules of new names, and nobody may choose a given one', async () => {
    const env = await start();
    const { bearer, character } = await turned(env);
    const other = await turned(env);
    const given = GIVEN.all.find(({ name }) => name !== character.name)?.name ?? '';
    const code = async (name: string) =>
      (await choose(env, bearer, character.id, name)).body as { error?: { code: string } };
    expect((await code('x')).error?.code).toBe('character_name_invalid');
    expect((await code('Spravce')).error?.code).toBe('character_name_reserved');
    expect((await code(given)).error?.code).toBe('character_name_reserved');
    const plain = given.normalize('NFD').replace(/\p{M}/gu, '');
    expect(plain).not.toBe(given);
    expect((await code(plain)).error?.code).toBe('character_name_reserved');
    expect((await choose(env, other.bearer, other.character.id, 'Bořivoj')).status).toBe(200);
    expect((await code('BOŘIVOJ')).error?.code).toBe('character_name_taken');
    // Not only the exact list is meant: a name that merely begins alike is free.
    expect((await choose(env, bearer, character.id, 'Hostivít')).status).toBe(200);

    const created = await env.harness.accounts.create({ email: testEmail(), passwordHash: 'x' });
    if (!created.ok) throw new Error(created.reason);
    const { id } = created.account;
    env.harness.accounts.setEmailVerifiedAt(id, new Date());
    const { token } = await env.harness.deps.tokens.issue(id, 0);
    const answer = await env.call('POST', API_ROUTES.characters, {
      bearer: token,
      body: { name: given.toLowerCase(), ...CLASS },
    });
    expect(answer.body).toEqual(httpErrorBody('character_name_reserved'));
  });

  it('waits until the character is out of the world, and never touches one of somebody else', async () => {
    const characterGate = new CharacterDeletionGate();
    const env = await start({ patch: { characterGate } });
    const { bearer, character } = await turned(env);
    const stranger = await turned(env);
    const missing = { status: 404, body: httpErrorBody('not_found') };
    for (const id of [stranger.character.id, randomUUID(), 'x']) {
      expect(errorOf(await choose(env, bearer, id, 'Bořivoj'))).toEqual(missing);
    }
    let present = true;
    characterGate.attach(() => ({
      isCharacterPresent: () => present,
      enteredAtMs: () => null,
    }));
    const online = { status: 409, body: httpErrorBody('character_online') };
    expect(errorOf(await choose(env, bearer, character.id, 'Bořivoj'))).toEqual(online);
    present = false;
    const readAt = Date.now() - 1;
    expect((await choose(env, bearer, character.id, 'Bořivoj')).status).toBe(200);
    // Who read the old name before may not come in with it; the next join reads the new one.
    expect(characterGate.isDeletedSince(character.id, readAt)).toBe(true);
    expect(characterGate.isDeletedSince(character.id, Date.now() + 1)).toBe(false);
  });
});
