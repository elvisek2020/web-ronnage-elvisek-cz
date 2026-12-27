/**
 * P1 password reset service and the in-memory token repository (docs/milestones/P1.md §3.3–3.4,
 * §13.1, ADR 0018). Manual clock, recording mailer, generated addresses and passwords; no token,
 * link or password is ever printed.
 */
import { Writable } from 'node:stream';
import {
  isPasswordResetTokenFormat,
  PASSWORD_RESET_TOKEN_LENGTH,
  RESET_PASSWORD_PATH,
} from '@ronnage/protocol';
import { pino } from 'pino';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PasswordHasher } from '../src/auth/password';
import {
  createPasswordResetService,
  generatePasswordResetToken,
  hashPasswordResetToken,
  type PasswordResetService,
  type PasswordResetServiceDeps,
} from '../src/auth/password-reset';
import type { PasswordResetRepository } from '../src/auth/types';
import { createRateLimiter } from '../src/http/rate-limit';
import type { Logger } from '../src/logger';
import { createRecordingMailer, type RecordingMailer } from '../src/mail';
import { createMetrics, type ServerMetrics } from '../src/metrics';
import {
  createMemoryAccountRepository,
  createMemoryEmailVerificationRepository,
  createMemoryPasswordResetRepository,
  createMemorySessionRepository,
  type MemoryAccountRepository,
  type MemoryEmailVerificationRepository,
  type MemoryPasswordResetRepository,
  type MemorySessionRepository,
} from '../src/persistence';
import {
  counterValue,
  fakePasswordHasher,
  type ManualClock,
  manualClock,
  TEST_PUBLIC_BASE_URL,
  testEmail,
  testPassword,
  testPasswordResetComposer,
} from './support-http';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const TTL_S = 3600;
const COOLDOWN_S = 60;
const MAX_PER_DAY = 5;

/** Token of the link in a recorded message (the test composer puts the link in `actionUrl`). */
function tokenOf(mailer: RecordingMailer, index = -1): string {
  const message = mailer.sent.at(index);
  if (!message) throw new Error('no reset e-mail recorded');
  const token = new URLSearchParams(new URL(message.actionUrl).hash.slice(1)).get('token');
  if (!token) throw new Error('reset link without token');
  return token;
}

/** Collects pino JSON lines (to assert what is and is not logged). */
function captureLogger() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _encoding, done) {
      lines.push(chunk.toString('utf8'));
      done();
    },
  });
  return { logger: pino({ level: 'trace' }, stream), lines };
}

/** A hasher that counts its calls (cheap fake underneath). */
function countingHasher(): PasswordHasher & { calls: () => number } {
  const inner = fakePasswordHasher();
  let calls = 0;
  return {
    hash: (password) => {
      calls += 1;
      return inner.hash(password);
    },
    verify: (hash, password) => inner.verify(hash, password),
    verifyDummy: (password) => inner.verifyDummy(password),
    calls: () => calls,
  };
}

interface Env {
  clock: ManualClock;
  accounts: MemoryAccountRepository;
  sessions: MemorySessionRepository;
  verifications: MemoryEmailVerificationRepository;
  tokens: MemoryPasswordResetRepository;
  mailer: RecordingMailer;
  metrics: ServerMetrics;
  hasher: ReturnType<typeof countingHasher>;
  lines: string[];
  service: PasswordResetService;
}

function setup(overrides: Partial<PasswordResetServiceDeps> & { logger?: Logger } = {}): Env {
  const clock = manualClock();
  const accounts = createMemoryAccountRepository({ now: clock.now });
  const sessions = createMemorySessionRepository({ now: clock.now });
  const verifications = createMemoryEmailVerificationRepository(accounts, { now: clock.now });
  const tokens = createMemoryPasswordResetRepository(
    { accounts, sessions, emailVerifications: verifications },
    { now: clock.now },
  );
  const mailer = createRecordingMailer();
  const metrics = createMetrics();
  const hasher = countingHasher();
  const { logger, lines } = captureLogger();
  const service = createPasswordResetService({
    accounts,
    tokens,
    passwordChanged: () => {},
    passwords: hasher,
    mailer,
    compose: testPasswordResetComposer,
    enabled: true,
    tokenTtlS: TTL_S,
    publicBaseUrl: TEST_PUBLIC_BASE_URL,
    cooldown: createRateLimiter({ max: 1, windowS: COOLDOWN_S }, clock.now),
    daily: createRateLimiter({ max: MAX_PER_DAY, windowS: 86_400 }, clock.now),
    now: clock.now,
    logger,
    metrics,
    ...overrides,
  });
  return {
    clock,
    accounts,
    sessions,
    verifications,
    tokens,
    mailer,
    metrics,
    hasher,
    lines,
    service,
  };
}

async function newAccount(env: Env, label = 'reset') {
  const email = testEmail(label);
  const created = await env.accounts.create({ email, passwordHash: 'fake$old-password' });
  if (!created.ok) throw new Error('account not created');
  return created.account;
}

describe('password reset token helpers', () => {
  it('generates distinct 43-character base64url tokens', () => {
    const tokens = new Set(Array.from({ length: 50 }, () => generatePasswordResetToken()));
    expect(tokens.size).toBe(50);
    for (const token of tokens) {
      expect(token).toHaveLength(PASSWORD_RESET_TOKEN_LENGTH);
      expect(isPasswordResetTokenFormat(token)).toBe(true);
    }
  });

  it('hashes with SHA-256 (hex), deterministically', () => {
    const token = generatePasswordResetToken();
    const hash = hashPasswordResetToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(hashPasswordResetToken(token));
    expect(hash).not.toContain(token);
  });
});

describe('PasswordResetService.request', () => {
  let env: Env;
  beforeEach(() => {
    env = setup();
  });

  it('sends a one-time link to the account address and stores only the hash', async () => {
    const account = await newAccount(env);
    await expect(env.service.request(`  ${account.email.toUpperCase()} `)).resolves.toBe('sent');
    await env.service.idle();
    expect(env.mailer.sent).toHaveLength(1);
    const message = env.mailer.sent[0];
    expect(message?.to).toBe(account.email);
    expect(message?.kind).toBe('reset_password');
    expect(
      message?.actionUrl.startsWith(`${TEST_PUBLIC_BASE_URL}${RESET_PASSWORD_PATH}#token=`),
    ).toBe(true);
    const token = tokenOf(env.mailer);
    expect(isPasswordResetTokenFormat(token)).toBe(true);
    const rows = env.tokens.all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      tokenHash: hashPasswordResetToken(token),
      accountId: account.id,
      usedAt: null,
    });
    expect(rows[0]?.expiresAt.getTime()).toBe(env.clock.now() + TTL_S * 1000);
    expect(await counterValue(env.metrics, 'passwordResetRequests', { result: 'sent' })).toBe(1);
    expect(
      await counterValue(env.metrics, 'mailsSent', { kind: 'reset_password', result: 'ok' }),
    ).toBe(1);
  });

  it('sends nothing for unknown, malformed and banned addresses', async () => {
    await expect(env.service.request(testEmail('nobody'))).resolves.toBe('unknown_account');
    await expect(env.service.request('not-an-address')).resolves.toBe('invalid_email');
    await expect(env.service.request('')).resolves.toBe('invalid_email');
    const banned = await newAccount(env, 'banned');
    env.accounts.setBannedUntil(banned.id, new Date(env.clock.now() + DAY_MS));
    await expect(env.service.request(banned.email)).resolves.toBe('banned');
    // An expired ban no longer blocks the reset.
    env.accounts.setBannedUntil(banned.id, new Date(env.clock.now() - 1));
    await expect(env.service.request(banned.email)).resolves.toBe('sent');
    await env.service.idle();
    expect(env.mailer.sent.map((m) => m.to)).toEqual([banned.email]);
    for (const result of ['unknown_account', 'invalid_email', 'banned']) {
      expect(await counterValue(env.metrics, 'passwordResetRequests', { result })).toBe(
        result === 'invalid_email' ? 2 : 1,
      );
    }
  });

  it('sends nothing when disabled (no mail transport)', async () => {
    env = setup({ enabled: false });
    const account = await newAccount(env);
    await expect(env.service.request(account.email)).resolves.toBe('disabled');
    expect(env.mailer.sent).toHaveLength(0);
    expect(env.tokens.all()).toHaveLength(0);
    expect(await counterValue(env.metrics, 'passwordResetRequests', { result: 'disabled' })).toBe(
      1,
    );
  });

  it('applies the per-account cooldown and daily limit silently', async () => {
    const account = await newAccount(env);
    await expect(env.service.request(account.email)).resolves.toBe('sent');
    await expect(env.service.request(account.email)).resolves.toBe('cooldown');
    env.clock.advance(COOLDOWN_S * 1000);
    for (let i = 1; i < MAX_PER_DAY; i += 1) {
      await expect(env.service.request(account.email)).resolves.toBe('sent');
      env.clock.advance(COOLDOWN_S * 1000);
    }
    await expect(env.service.request(account.email)).resolves.toBe('daily_limit');
    // The daily rejection gave the cooldown hit back: still daily_limit, not cooldown.
    await expect(env.service.request(account.email)).resolves.toBe('daily_limit');
    // Another account is not affected.
    const other = await newAccount(env, 'other');
    await expect(env.service.request(other.email)).resolves.toBe('sent');
    env.clock.advance(DAY_MS);
    await expect(env.service.request(account.email)).resolves.toBe('sent');
    await env.service.idle();
    expect(env.mailer.sent.filter((m) => m.to === account.email)).toHaveLength(MAX_PER_DAY + 1);
    expect(await counterValue(env.metrics, 'passwordResetRequests', { result: 'cooldown' })).toBe(
      1,
    );
    expect(
      await counterValue(env.metrics, 'passwordResetRequests', { result: 'daily_limit' }),
    ).toBe(2);
  });

  it('newest link wins: an older token stops working', async () => {
    const account = await newAccount(env);
    await env.service.request(account.email);
    const first = tokenOf(env.mailer);
    env.clock.advance(COOLDOWN_S * 1000);
    await env.service.request(account.email);
    const second = tokenOf(env.mailer);
    expect(second).not.toBe(first);
    expect(env.tokens.all().map((row) => row.tokenHash)).toEqual([hashPasswordResetToken(second)]);
    await expect(env.service.confirm(first, testPassword())).resolves.toEqual({
      ok: false,
      error: 'reset_token_invalid',
    });
    await expect(env.service.confirm(second, testPassword())).resolves.toMatchObject({ ok: true });
  });

  it('a repository failure releases the limits, counts error and rejects', async () => {
    const account = await newAccount(env);
    const failing: PasswordResetRepository = {
      ...env.tokens,
      issue: () => Promise.reject(new Error('db down')),
    };
    const cooldown = createRateLimiter({ max: 1, windowS: COOLDOWN_S }, env.clock.now);
    const daily = createRateLimiter({ max: MAX_PER_DAY, windowS: 86_400 }, env.clock.now);
    const broken = setup({ tokens: failing, accounts: env.accounts, cooldown, daily });
    await expect(broken.service.request(account.email)).rejects.toThrow('db down');
    expect(await counterValue(broken.metrics, 'passwordResetRequests', { result: 'error' })).toBe(
      1,
    );
    expect(cooldown.peek(account.id).ok).toBe(true);
    expect(daily.size()).toBe(0);
    expect(broken.mailer.sent).toHaveLength(0);
  });

  it('a failed delivery is logged and counted, never unhandled', async () => {
    const account = await newAccount(env);
    env.mailer.failWith(new Error('smtp down'));
    await expect(env.service.request(account.email)).resolves.toBe('sent');
    await env.service.idle();
    expect(
      await counterValue(env.metrics, 'mailsSent', { kind: 'reset_password', result: 'error' }),
    ).toBe(1);
    const errors = env.lines.map((line) => JSON.parse(line) as { level: number; msg: string });
    expect(
      errors.some((entry) => entry.level === 50 && entry.msg === 'password reset e-mail failed'),
    ).toBe(true);
  });

  it('idle() waits for deliveries still in flight', async () => {
    const account = await newAccount(env);
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slow = {
      ...env.mailer,
      send: vi.fn(async () => {
        await gate;
        return 'smtp' as const;
      }),
    };
    const delayed = setup({ mailer: slow, accounts: env.accounts });
    await expect(delayed.service.request(account.email)).resolves.toBe('sent');
    let settled = false;
    const idle = delayed.service.idle().then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    release();
    await idle;
    expect(settled).toBe(true);
    expect(slow.send).toHaveBeenCalledTimes(1);
  });
});

describe('PasswordResetService.confirm', () => {
  let env: Env;
  beforeEach(() => {
    env = setup();
  });

  async function issued(label = 'confirm') {
    const account = await newAccount(env, label);
    await env.service.request(account.email);
    await env.service.idle();
    return { account, token: tokenOf(env.mailer) };
  }

  it('sets the new password, verifies the e-mail, revokes every session, single use', async () => {
    const { account, token } = await issued();
    // Two refresh families and an already revoked row.
    const expiresAt = new Date(env.clock.now() + DAY_MS);
    await env.sessions.insert({
      tokenHash: 's1',
      accountId: account.id,
      familyId: 'f1',
      expiresAt,
      credentialsEpoch: 0,
    });
    await env.sessions.insert({
      tokenHash: 's2',
      accountId: account.id,
      familyId: 'f2',
      expiresAt,
      credentialsEpoch: 0,
    });
    await env.sessions.insert({
      tokenHash: 's3',
      accountId: account.id,
      familyId: 'f3',
      expiresAt,
      credentialsEpoch: 0,
    });
    await env.sessions.revokeFamily('f3', new Date(env.clock.now() - 1000));
    const stranger = await newAccount(env, 'stranger');
    await env.sessions.insert({
      tokenHash: 'x1',
      accountId: stranger.id,
      familyId: 'g',
      expiresAt,
      credentialsEpoch: 0,
    });
    // An unused verification token of the account goes too.
    await env.verifications.issue(
      { accountId: account.id, tokenHash: 'v1', expiresAt },
      new Date(env.clock.now()),
    );

    const password = testPassword();
    env.clock.advance(1000);
    const result = await env.service.confirm(token, password);
    expect(result).toEqual({
      ok: true,
      accountId: account.id,
      email: account.email,
      verifiedNow: true,
      sessionsRevoked: 2,
    });
    const stored = await env.accounts.findById(account.id);
    expect(stored?.passwordHash).toBe(`fake$${password}`);
    expect(stored?.emailVerifiedAt?.getTime()).toBe(env.clock.now());
    const byHash = new Map(env.sessions.all().map((row) => [row.tokenHash, row]));
    expect(byHash.get('s1')?.revokedAt?.getTime()).toBe(env.clock.now());
    expect(byHash.get('s2')?.revokedAt?.getTime()).toBe(env.clock.now());
    expect(byHash.get('s3')?.revokedAt?.getTime()).toBe(env.clock.now() - 2000);
    expect(byHash.get('x1')?.revokedAt).toBeNull();
    expect(env.verifications.all()).toHaveLength(0);
    expect(env.tokens.all()[0]?.usedAt?.getTime()).toBe(env.clock.now());

    await expect(env.service.confirm(token, testPassword())).resolves.toEqual({
      ok: false,
      error: 'reset_token_invalid',
    });
    expect((await env.accounts.findById(account.id))?.passwordHash).toBe(`fake$${password}`);
    expect(env.hasher.calls()).toBe(1);
  });

  it('keeps an existing verification time (verifiedNow false)', async () => {
    const { account, token } = await issued();
    const verifiedAt = new Date(env.clock.now() - DAY_MS);
    env.accounts.setEmailVerifiedAt(account.id, verifiedAt);
    const result = await env.service.confirm(token, testPassword());
    expect(result).toMatchObject({ ok: true, verifiedNow: false, sessionsRevoked: 0 });
    expect((await env.accounts.findById(account.id))?.emailVerifiedAt).toEqual(verifiedAt);
  });

  it('expires exactly at the TTL', async () => {
    const { token } = await issued();
    env.clock.advance(TTL_S * 1000 - 1);
    const early = await env.tokens.peek(hashPasswordResetToken(token), new Date(env.clock.now()));
    expect(early.ok).toBe(true);
    env.clock.advance(1);
    await expect(env.service.confirm(token, testPassword())).resolves.toEqual({
      ok: false,
      error: 'reset_token_expired',
    });
    expect(env.hasher.calls()).toBe(0);
  });

  it('a malformed token or a policy-violating password never touches the repository', async () => {
    const peek = vi.spyOn(env.tokens, 'peek');
    const consume = vi.spyOn(env.tokens, 'consume');
    const valid = generatePasswordResetToken();
    await expect(env.service.confirm('short', testPassword())).resolves.toEqual({
      ok: false,
      error: 'reset_token_invalid',
    });
    await expect(env.service.confirm(`${valid}=`, testPassword())).resolves.toEqual({
      ok: false,
      error: 'reset_token_invalid',
    });
    await expect(env.service.confirm(valid, 'x'.repeat(9))).resolves.toEqual({
      ok: false,
      error: 'password_too_short',
      params: { min: 10 },
    });
    await expect(env.service.confirm(valid, 'x'.repeat(129))).resolves.toEqual({
      ok: false,
      error: 'password_too_long',
      params: { max: 128 },
    });
    expect(peek).not.toHaveBeenCalled();
    expect(consume).not.toHaveBeenCalled();
    expect(env.hasher.calls()).toBe(0);
  });

  it('an unknown token is invalid and costs no hash', async () => {
    await expect(
      env.service.confirm(generatePasswordResetToken(), testPassword()),
    ).resolves.toEqual({ ok: false, error: 'reset_token_invalid' });
    expect(env.hasher.calls()).toBe(0);
  });

  it('a token used between peek and consume answers invalid', async () => {
    const { token } = await issued();
    const original = env.tokens.consume.bind(env.tokens);
    // Somebody else consumes the token while this request hashes.
    vi.spyOn(env.tokens, 'consume').mockImplementationOnce(async (hash, passwordHash, now) => {
      await original(hash, 'fake$other', now);
      return original(hash, passwordHash, now);
    });
    await expect(env.service.confirm(token, testPassword())).resolves.toEqual({
      ok: false,
      error: 'reset_token_invalid',
    });
  });

  it('two parallel confirms of one token: exactly one ok', async () => {
    const { token } = await issued();
    const results = await Promise.all([
      env.service.confirm(token, testPassword()),
      env.service.confirm(token, testPassword()),
    ]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toEqual([
      { ok: false, error: 'reset_token_invalid' },
    ]);
  });
});

describe('PasswordResetService logging', () => {
  it('never logs the token, the link, the address or the password', async () => {
    const env = setup();
    const account = await newAccount(env, 'logcheck');
    await env.service.request(account.email);
    await env.service.request(testEmail('unknown'));
    await env.service.idle();
    const token = tokenOf(env.mailer);
    const password = testPassword();
    await env.service.confirm(token, password);
    env.mailer.failWith(new Error('smtp down'));
    env.clock.advance(COOLDOWN_S * 1000);
    await env.service.request(account.email);
    await env.service.idle();

    const all = env.lines.join('\n');
    expect(env.lines.length).toBeGreaterThan(0);
    expect(all).not.toContain(token);
    expect(all).not.toContain(hashPasswordResetToken(token));
    expect(all).not.toContain('reset-password');
    expect(all).not.toContain('@ronnage.test');
    expect(all).not.toContain(password);
    expect(all).toContain('password reset e-mail sent');
    expect(all).toContain('"msg":"password reset"');
  });
});

describe('memory PasswordResetRepository', () => {
  it('deleteStale removes expired and used rows up to the cut-off', async () => {
    const env = setup();
    const account = await newAccount(env);
    const t0 = env.clock.now();
    const at = (ms: number) => new Date(t0 + ms);
    await env.tokens.issue(
      { accountId: account.id, tokenHash: 'a', expiresAt: at(HOUR_MS) },
      at(0),
    );
    await env.tokens.consume('a', 'fake$x', at(1000));
    const other = await newAccount(env, 'other');
    await env.tokens.issue({ accountId: other.id, tokenHash: 'b', expiresAt: at(HOUR_MS) }, at(0));
    const third = await newAccount(env, 'third');
    await env.tokens.issue(
      { accountId: third.id, tokenHash: 'c', expiresAt: at(3 * HOUR_MS) },
      at(0),
    );

    await expect(env.tokens.deleteStale(at(999))).resolves.toBe(0);
    await expect(env.tokens.deleteStale(at(1000))).resolves.toBe(1); // used at 1000
    await expect(env.tokens.deleteStale(at(HOUR_MS))).resolves.toBe(1); // expired at 1 h
    expect(env.tokens.all().map((row) => row.tokenHash)).toEqual(['c']);
  });

  it('peek reports not_found, used and expired without changing anything', async () => {
    const env = setup();
    const account = await newAccount(env);
    const now = new Date(env.clock.now());
    await expect(env.tokens.peek('none', now)).resolves.toEqual({
      ok: false,
      reason: 'not_found',
    });
    await env.tokens.issue(
      { accountId: account.id, tokenHash: 'h', expiresAt: new Date(+now + HOUR_MS) },
      now,
    );
    await expect(env.tokens.peek('h', now)).resolves.toEqual({ ok: true, accountId: account.id });
    await expect(env.tokens.peek('h', new Date(+now + HOUR_MS))).resolves.toEqual({
      ok: false,
      reason: 'expired',
    });
    await env.tokens.consume('h', 'fake$y', now);
    await expect(env.tokens.peek('h', now)).resolves.toEqual({ ok: false, reason: 'used' });
    await expect(env.tokens.consume('h', 'fake$z', now)).resolves.toEqual({
      ok: false,
      reason: 'used',
    });
  });
});
