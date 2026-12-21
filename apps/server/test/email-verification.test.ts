/**
 * M4.1 e-mail verification service, gate and the in-memory token repository
 * (docs/milestones/M4.1.md §4.2, §5.1, §13.1). Manual clock, recording mailer, generated
 * addresses; no token is ever printed.
 */
import { Writable } from 'node:stream';
import {
  EMAIL_VERIFICATION_TOKEN_LENGTH,
  emailVerificationLink,
  isEmailVerificationTokenFormat,
} from '@ronnage/protocol';
import { pino } from 'pino';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  createEmailVerificationGate,
  createEmailVerificationService,
  type EmailVerificationService,
  generateVerificationToken,
  hashVerificationToken,
} from '../src/auth/email-verification';
import type { AccountRecord } from '../src/auth/types';
import type { Logger } from '../src/logger';
import { createRecordingMailer, type RecordingMailer } from '../src/mail';
import { createMetrics, type ServerMetrics } from '../src/metrics';
import {
  createMemoryAccountRepository,
  createMemoryEmailVerificationRepository,
  type MemoryAccountRepository,
  type MemoryEmailVerificationRepository,
} from '../src/persistence';
import {
  counterValue,
  type ManualClock,
  manualClock,
  TEST_PUBLIC_BASE_URL,
  testEmail,
  testVerificationComposer,
} from './support-http';

const DAY_S = 24 * 3600;
const DAY_MS = DAY_S * 1000;

/** Token of the link in a recorded message (the test composer puts the link in `actionUrl`). */
function tokenOf(mailer: RecordingMailer, index = -1): string {
  const message = mailer.sent.at(index);
  if (!message) throw new Error('no verification e-mail recorded');
  const token = new URLSearchParams(new URL(message.actionUrl).hash.slice(1)).get('token');
  if (!token) throw new Error('verification link without token');
  return token;
}

function view(account: AccountRecord) {
  return { id: account.id, email: account.email, emailVerified: account.emailVerifiedAt !== null };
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

describe('verification token helpers', () => {
  it('generates distinct 43-character base64url tokens', () => {
    const tokens = new Set(Array.from({ length: 50 }, () => generateVerificationToken()));
    expect(tokens.size).toBe(50);
    for (const token of tokens) {
      expect(token).toHaveLength(EMAIL_VERIFICATION_TOKEN_LENGTH);
      expect(isEmailVerificationTokenFormat(token)).toBe(true);
    }
  });

  it('hashes with SHA-256 (hex) and never returns the token itself', () => {
    const token = generateVerificationToken();
    const hash = hashVerificationToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(hashVerificationToken(token));
    expect(hash).not.toBe(hashVerificationToken(generateVerificationToken()));
    // Known vector: SHA-256("abc").
    expect(hashVerificationToken('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});

describe('EmailVerificationService (memory repository)', () => {
  let clock: ManualClock;
  let accounts: MemoryAccountRepository;
  let tokens: MemoryEmailVerificationRepository;
  let mailer: RecordingMailer;
  let metrics: ServerMetrics;
  let service: EmailVerificationService;
  let account: AccountRecord;

  function makeService(overrides: { required?: boolean; logger?: Logger } = {}) {
    return createEmailVerificationService({
      tokens,
      mailer,
      compose: testVerificationComposer,
      required: overrides.required ?? true,
      tokenTtlS: DAY_S,
      publicBaseUrl: TEST_PUBLIC_BASE_URL,
      now: clock.now,
      logger: overrides.logger ?? pino({ level: 'silent' }),
      metrics,
    });
  }

  beforeEach(async () => {
    clock = manualClock();
    accounts = createMemoryAccountRepository({ now: clock.now });
    tokens = createMemoryEmailVerificationRepository(accounts, { now: clock.now });
    mailer = createRecordingMailer();
    metrics = createMetrics();
    service = makeService();
    const created = await accounts.create({ email: testEmail('verify'), passwordHash: 'x' });
    if (!created.ok) throw new Error('account not created');
    account = created.account;
  });

  it('issues a hashed token and mails a link built from PUBLIC_BASE_URL', async () => {
    await expect(service.sendVerification(view(account))).resolves.toBe('sent');
    await service.idle();
    expect(mailer.sent).toHaveLength(1);
    const message = mailer.sent[0];
    const token = tokenOf(mailer);
    expect(message?.to).toBe(account.email);
    expect(message?.actionUrl).toBe(emailVerificationLink(TEST_PUBLIC_BASE_URL, token));
    const rows = tokens.all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      accountId: account.id,
      tokenHash: hashVerificationToken(token),
      usedAt: null,
    });
    expect(rows[0]?.expiresAt.getTime()).toBe(clock.now() + DAY_MS);
    // Only the hash is stored.
    expect(JSON.stringify(rows)).not.toContain(token);
    expect(await counterValue(metrics, 'mailsSent', { kind: 'verify_email', result: 'ok' })).toBe(
      1,
    );
  });

  it('sends nothing when not required or already verified', async () => {
    const off = makeService({ required: false });
    await expect(off.sendVerification(view(account))).resolves.toBe('not_required');
    await expect(service.sendVerification({ ...view(account), emailVerified: true })).resolves.toBe(
      'already_verified',
    );
    expect(mailer.sent).toHaveLength(0);
    expect(tokens.all()).toHaveLength(0);
  });

  it('verifies once; a second use answers already_verified', async () => {
    await service.sendVerification(view(account));
    const token = tokenOf(mailer);
    clock.advance(5_000);
    await expect(service.verify(token)).resolves.toEqual({
      ok: true,
      status: 'verified',
      accountId: account.id,
    });
    expect((await accounts.findById(account.id))?.emailVerifiedAt?.getTime()).toBe(clock.now());
    await expect(service.verify(token)).resolves.toEqual({
      ok: true,
      status: 'already_verified',
      accountId: account.id,
    });
  });

  it('expires exactly at the TTL (expires_at <= now)', async () => {
    await service.sendVerification(view(account));
    const token = tokenOf(mailer);
    clock.advance(DAY_MS - 1);
    expect(await tokens.hasActiveToken(account.id, new Date(clock.now()))).toBe(true);
    clock.advance(1);
    expect(await tokens.hasActiveToken(account.id, new Date(clock.now()))).toBe(false);
    await expect(service.verify(token)).resolves.toEqual({
      ok: false,
      error: 'verification_token_expired',
    });
    expect((await accounts.findById(account.id))?.emailVerifiedAt).toBeNull();
  });

  it('a newer link invalidates older ones', async () => {
    await service.sendVerification(view(account));
    const first = tokenOf(mailer);
    clock.advance(1_000);
    await service.sendVerification(view(account));
    const second = tokenOf(mailer);
    expect(second).not.toBe(first);
    expect(tokens.all()).toHaveLength(1);
    await expect(service.verify(first)).resolves.toEqual({
      ok: false,
      error: 'verification_token_invalid',
    });
    await expect(service.verify(second)).resolves.toMatchObject({ ok: true, status: 'verified' });
  });

  it('rejects malformed and unknown tokens as invalid', async () => {
    for (const token of ['', 'short', 'x'.repeat(43) + '!', 'ä'.repeat(43)]) {
      await expect(service.verify(token)).resolves.toEqual({
        ok: false,
        error: 'verification_token_invalid',
      });
    }
    await expect(service.verify(generateVerificationToken())).resolves.toEqual({
      ok: false,
      error: 'verification_token_invalid',
    });
  });

  it('logs a failed delivery without token, link or address and does not reject', async () => {
    const { logger, lines } = captureLogger();
    const logged = makeService({ logger });
    mailer.failWith(new Error('SMTP delivery failed (ECONNECTION)'));
    await expect(logged.sendVerification(view(account))).resolves.toBe('sent');
    await logged.idle();
    const row = tokens.all()[0];
    expect(row).toBeDefined();
    const output = lines.join('');
    expect(output).toContain('verification e-mail failed');
    expect(output).toContain(account.id);
    expect(output).not.toContain(account.email);
    expect(output).not.toContain(TEST_PUBLIC_BASE_URL);
    expect(output).not.toContain('token=');
    expect(output).not.toContain(row?.tokenHash ?? '<none>');
    const errorLine = lines
      .map((line) => JSON.parse(line) as { level: number; msg: string })
      .find((entry) => entry.msg === 'verification e-mail failed');
    expect(errorLine?.level).toBe(50);
    expect(
      await counterValue(metrics, 'mailsSent', { kind: 'verify_email', result: 'error' }),
    ).toBe(1);
  });

  it('never logs the token or link on success either', async () => {
    const { logger, lines } = captureLogger();
    const logged = makeService({ logger });
    await logged.sendVerification(view(account));
    await logged.idle();
    const token = tokenOf(mailer);
    await logged.verify(token);
    const output = lines.join('');
    expect(output).toContain('verification e-mail sent');
    expect(output).toContain('e-mail verified');
    expect(output).not.toContain(token);
    expect(output).not.toContain(account.email);
  });

  it('propagates a storage error before anything is sent', async () => {
    const failing = createEmailVerificationService({
      tokens: { ...tokens, issue: () => Promise.reject(new Error('db down')) },
      mailer,
      compose: testVerificationComposer,
      required: true,
      tokenTtlS: DAY_S,
      publicBaseUrl: TEST_PUBLIC_BASE_URL,
      now: clock.now,
      logger: pino({ level: 'silent' }),
      metrics,
    });
    await expect(failing.sendVerification(view(account))).rejects.toThrow('db down');
    expect(mailer.sent).toHaveLength(0);
  });

  it('idle() waits for deliveries still in flight', async () => {
    let finish: (() => void) | undefined;
    const slow = createEmailVerificationService({
      tokens,
      mailer: {
        ...mailer,
        send: () =>
          new Promise((resolve) => {
            finish = () => resolve('smtp');
          }),
      },
      compose: testVerificationComposer,
      required: true,
      tokenTtlS: DAY_S,
      publicBaseUrl: TEST_PUBLIC_BASE_URL,
      now: clock.now,
      logger: pino({ level: 'silent' }),
      metrics,
    });
    await slow.sendVerification(view(account));
    let settled = false;
    const idle = slow.idle().then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    finish?.();
    await idle;
    expect(settled).toBe(true);
  });
});

describe('memory EmailVerificationRepository', () => {
  let clock: ManualClock;
  let accounts: MemoryAccountRepository;
  let tokens: MemoryEmailVerificationRepository;
  let accountId: string;

  beforeEach(async () => {
    clock = manualClock();
    accounts = createMemoryAccountRepository({ now: clock.now });
    tokens = createMemoryEmailVerificationRepository(accounts, { now: clock.now });
    const created = await accounts.create({ email: testEmail('repo'), passwordHash: 'x' });
    if (!created.ok) throw new Error('account not created');
    accountId = created.account.id;
  });

  const at = () => new Date(clock.now());
  const issue = (tokenHash: string, ttlMs = DAY_MS) =>
    tokens.issue({ accountId, tokenHash, expiresAt: new Date(clock.now() + ttlMs) }, at());

  it('issue supersedes the unused token; consume marks the row used', async () => {
    await issue('h1');
    await issue('h2');
    expect(tokens.all().map((row) => row.tokenHash)).toEqual(['h2']);
    await expect(tokens.consume('h2', at())).resolves.toEqual({ ok: true, accountId });
    expect(tokens.all()).toMatchObject([{ tokenHash: 'h2', usedAt: at() }]);
    expect(await tokens.hasActiveToken(accountId, at())).toBe(false);
  });

  it('issue keeps used rows but drops unused and expired ones', async () => {
    await issue('used');
    await tokens.consume('used', at());
    await issue('next');
    expect(
      tokens
        .all()
        .map((row) => row.tokenHash)
        .sort(),
    ).toEqual(['next', 'used']);
    await expect(tokens.consume('used', at())).resolves.toEqual({
      ok: false,
      reason: 'used',
      accountId,
    });
  });

  it('two parallel consumes of one token: exactly one ok', async () => {
    await issue('race');
    const results = await Promise.all([tokens.consume('race', at()), tokens.consume('race', at())]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toEqual([
      { ok: false, reason: 'used', accountId },
    ]);
  });

  it('does not overwrite an earlier verification time', async () => {
    const earlier = new Date(clock.now() - 1_000);
    accounts.setEmailVerifiedAt(accountId, earlier);
    await issue('late');
    await tokens.consume('late', at());
    expect((await accounts.findById(accountId))?.emailVerifiedAt).toEqual(earlier);
  });

  it('reports unknown and expired tokens', async () => {
    await expect(tokens.consume('nope', at())).resolves.toEqual({ ok: false, reason: 'not_found' });
    await issue('old', 1_000);
    clock.advance(1_000);
    await expect(tokens.consume('old', at())).resolves.toEqual({
      ok: false,
      reason: 'expired',
      accountId,
    });
  });
});

describe('EmailVerificationGate', () => {
  it('answers from the account record when required', async () => {
    const accounts = createMemoryAccountRepository();
    const created = await accounts.create({ email: testEmail('gate'), passwordHash: 'x' });
    if (!created.ok) throw new Error('account not created');
    const gate = createEmailVerificationGate(accounts, true);
    await expect(gate.status(created.account.id)).resolves.toBe('unverified');
    accounts.setEmailVerifiedAt(created.account.id, new Date());
    await expect(gate.status(created.account.id)).resolves.toBe('verified');
    await expect(gate.status('8d0a3a34-56c1-4bb1-9e0e-0a1cf7f2a111')).resolves.toBe(
      'unknown_account',
    );
  });

  it('always answers verified without touching the repository when not required', async () => {
    const gate = createEmailVerificationGate(
      { findById: () => Promise.reject(new Error('must not be called')) },
      false,
    );
    await expect(gate.status('anything')).resolves.toBe('verified');
  });

  it('propagates repository errors', async () => {
    const gate = createEmailVerificationGate(
      { findById: () => Promise.reject(new Error('db down')) },
      true,
    );
    await expect(gate.status('x')).rejects.toThrow('db down');
  });
});
