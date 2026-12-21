/**
 * P1 password reset on PostgreSQL (docs/milestones/P1.md §3.2–3.3, §13.1, ADR 0018): the Drizzle
 * token repository (incl. a concurrent double consume and sessions racing a reset), migrations
 * 0004–0005 on top of 0003, and the HTTP
 * flow end to end on the Drizzle repositories. Needs a disposable PostgreSQL:
 * `DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { API_ROUTES, httpErrorBody } from '@ronnage/protocol';
import { eq } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { pino } from 'pino';
import { hashPasswordResetToken } from '../src/auth/password-reset';
import { generateRefreshToken, hashRefreshToken } from '../src/auth/refresh';
import { createAuthService } from '../src/auth/service';
import { createAccessTokenService } from '../src/auth/tokens';
import type {
  AccountRepository,
  EmailVerificationRepository,
  PasswordResetRepository,
  SessionRepository,
} from '../src/auth/types';
import {
  createAccountRepository,
  createCharacterRepository,
  createDatabase,
  createEmailVerificationRepository,
  createPasswordResetRepository,
  createSessionRepository,
  type Database,
  schema,
} from '../src/persistence';
import {
  createApiHarness,
  fakePasswordHasher,
  refreshCookieValue,
  request,
  type RunningApi,
  startApiServer,
  TEST_JWT_SECRET,
  testEmail,
  testPassword,
} from './support-http';

const url = process.env.DATABASE_URL;
const migrationsDir = fileURLToPath(new URL('../drizzle', import.meta.url));
const HOUR_MS = 3_600_000;

/** A random hash-shaped value (the repository only ever sees hashes). */
function randomHash(): string {
  return hashPasswordResetToken(randomBytes(32).toString('base64url'));
}

describe.skipIf(!url)('password reset on PostgreSQL', () => {
  let database: Database;
  let accounts: AccountRepository;
  let sessions: SessionRepository;
  let verifications: EmailVerificationRepository;
  let tokens: PasswordResetRepository;

  beforeAll(async () => {
    database = createDatabase(url ?? '');
    await database.migrate(migrationsDir);
    accounts = createAccountRepository(database.db);
    sessions = createSessionRepository(database.db);
    verifications = createEmailVerificationRepository(database.db);
    tokens = createPasswordResetRepository(database.db);
  });
  afterAll(async () => {
    await database.close();
  });

  async function newAccount(): Promise<string> {
    const created = await accounts.create({ email: testEmail('dbreset'), passwordHash: 'old' });
    if (!created.ok) throw new Error('account not created');
    return created.account.id;
  }

  const rowsOf = (accountId: string) =>
    database.db
      .select()
      .from(schema.passwordResetToken)
      .where(eq(schema.passwordResetToken.accountId, accountId));

  const accountRow = async (accountId: string) => {
    const [row] = await database.db
      .select({
        passwordHash: schema.account.passwordHash,
        emailVerifiedAt: schema.account.emailVerifiedAt,
        version: schema.account.version,
      })
      .from(schema.account)
      .where(eq(schema.account.id, accountId));
    if (!row) throw new Error('account row missing');
    return row;
  };

  const sessionsOf = (accountId: string) =>
    database.db.select().from(schema.session).where(eq(schema.session.accountId, accountId));

  const issue = (accountId: string, now: Date, ttlMs = HOUR_MS) => {
    const hash = randomHash();
    return tokens
      .issue({ accountId, tokenHash: hash, expiresAt: new Date(+now + ttlMs) }, now)
      .then(() => hash);
  };

  describe('Drizzle PasswordResetRepository', () => {
    it('issue: newest link wins, used rows stay', async () => {
      const accountId = await newAccount();
      const now = new Date();
      const used = await issue(accountId, now);
      await expect(tokens.consume(used, 'p1', now)).resolves.toMatchObject({ ok: true });
      const first = await issue(accountId, now);
      const second = await issue(accountId, now);
      const hashes = (await rowsOf(accountId)).map((row) => row.tokenHash).sort();
      expect(hashes).toEqual([used, second].sort());
      await expect(tokens.peek(first, now)).resolves.toEqual({ ok: false, reason: 'not_found' });
      await expect(tokens.peek(used, now)).resolves.toEqual({ ok: false, reason: 'used' });
      await expect(tokens.peek(second, now)).resolves.toEqual({ ok: true, accountId });
    });

    it('peek and consume expire at expires_at (<= now)', async () => {
      const accountId = await newAccount();
      const now = new Date();
      const hash = await issue(accountId, now);
      const expiresAt = new Date(+now + HOUR_MS);
      await expect(tokens.peek(hash, new Date(+expiresAt - 1))).resolves.toEqual({
        ok: true,
        accountId,
      });
      await expect(tokens.peek(hash, expiresAt)).resolves.toEqual({
        ok: false,
        reason: 'expired',
      });
      await expect(tokens.consume(hash, 'p', expiresAt)).resolves.toEqual({
        ok: false,
        reason: 'expired',
      });
      expect((await accountRow(accountId)).passwordHash).toBe('old');
      await expect(tokens.consume(randomHash(), 'p', now)).resolves.toEqual({
        ok: false,
        reason: 'not_found',
      });
    });

    it('consume: password, version, verification, other tokens, every session', async () => {
      const accountId = await newAccount();
      const otherAccount = await newAccount();
      const now = new Date();
      const expiresAt = new Date(+now + 30 * 24 * HOUR_MS);
      for (const familyId of [randomUUID(), randomUUID()]) {
        await sessions.insert({
          tokenHash: randomHash(),
          accountId,
          familyId,
          expiresAt,
          credentialsEpoch: 0,
        });
      }
      const revokedFamily = randomUUID();
      await sessions.insert({
        tokenHash: randomHash(),
        accountId,
        familyId: revokedFamily,
        expiresAt,
        credentialsEpoch: 0,
      });
      const earlier = new Date(+now - 60_000);
      await sessions.revokeFamily(revokedFamily, earlier);
      await sessions.insert({
        tokenHash: randomHash(),
        accountId: otherAccount,
        familyId: randomUUID(),
        expiresAt,
        credentialsEpoch: 0,
      });
      // An unused verification token and a second unused reset row (another process).
      await verifications.issue({ accountId, tokenHash: randomHash(), expiresAt }, now);
      const hash = await issue(accountId, now);
      const sibling = randomHash();
      await database.db
        .insert(schema.passwordResetToken)
        .values({ tokenHash: sibling, accountId, expiresAt: new Date(+now + HOUR_MS) });
      const before = await accountRow(accountId);
      expect(before.emailVerifiedAt).toBeNull();

      await expect(tokens.consume(hash, 'new-hash', now)).resolves.toEqual({
        ok: true,
        accountId,
        verifiedNow: true,
        sessionsRevoked: 2,
      });
      const after = await accountRow(accountId);
      expect(after.passwordHash).toBe('new-hash');
      expect(after.emailVerifiedAt?.getTime()).toBe(now.getTime());
      expect(after.version).toBe(before.version + 1);
      const rows = await rowsOf(accountId);
      expect(rows.map((row) => row.tokenHash)).toEqual([hash]);
      expect(rows[0]?.usedAt?.getTime()).toBe(now.getTime());
      expect(await verifications.hasActiveToken(accountId, now)).toBe(false);
      for (const row of await sessionsOf(accountId)) {
        expect(row.revokedAt?.getTime()).toBe(
          row.familyId === revokedFamily ? earlier.getTime() : now.getTime(),
        );
      }
      expect((await sessionsOf(otherAccount)).map((row) => row.revokedAt)).toEqual([null]);

      // A second reset keeps the first verification time (only set when null).
      const later = new Date(+now + 1000);
      const again = await issue(accountId, later);
      await expect(tokens.consume(again, 'newer-hash', later)).resolves.toEqual({
        ok: true,
        accountId,
        verifiedNow: false,
        sessionsRevoked: 0,
      });
      const last = await accountRow(accountId);
      expect(last.emailVerifiedAt?.getTime()).toBe(now.getTime());
      expect(last.passwordHash).toBe('newer-hash');
      expect(last.version).toBe(before.version + 2);
    });

    it('two concurrent consumes of one token: exactly one ok, the other used', async () => {
      for (let round = 0; round < 5; round += 1) {
        const accountId = await newAccount();
        const now = new Date();
        const hash = await issue(accountId, now);
        const versionBefore = (await accountRow(accountId)).version;
        const results = await Promise.all([
          tokens.consume(hash, 'first', now),
          tokens.consume(hash, 'second', now),
        ]);
        const winners = results.filter((result) => result.ok);
        expect(winners).toHaveLength(1);
        expect(results.filter((result) => !result.ok)).toEqual([{ ok: false, reason: 'used' }]);
        const after = await accountRow(accountId);
        expect(after.version).toBe(versionBefore + 1);
        expect(['first', 'second']).toContain(after.passwordHash);
      }
    });

    it('deleteStale removes expired and used rows up to the cut-off', async () => {
      const a = await newAccount();
      const b = await newAccount();
      const c = await newAccount();
      // Far in the past, so rows of other test files are not affected by the counts.
      const t0 = new Date(Date.UTC(2001, 0, 1));
      const at = (ms: number) => new Date(+t0 + ms);
      const used = await issue(a, at(0));
      await tokens.consume(used, 'x', at(1000));
      const expired = await issue(b, at(0), HOUR_MS);
      const live = await issue(c, at(0), 3 * HOUR_MS);
      // Counting is global: compare per hash instead.
      await tokens.deleteStale(at(999));
      const present = async () =>
        (
          await database.db
            .select({ hash: schema.passwordResetToken.tokenHash })
            .from(schema.passwordResetToken)
        )
          .map((row) => row.hash)
          .filter((hash) => [used, expired, live].includes(hash))
          .sort();
      expect(await present()).toEqual([used, expired, live].sort());
      expect(await tokens.deleteStale(at(1000))).toBeGreaterThanOrEqual(1);
      expect(await present()).toEqual([expired, live].sort());
      expect(await tokens.deleteStale(at(HOUR_MS))).toBeGreaterThanOrEqual(1);
      expect(await present()).toEqual([live]);
    });
  });

  describe('credentials epoch: sessions racing a reset (ADR 0018)', () => {
    const authWith = (verify: (hash: string, password: string) => Promise<boolean>) =>
      createAuthService({
        accounts,
        sessions,
        tokens: createAccessTokenService({ secret: TEST_JWT_SECRET, ttlS: 900, now: Date.now }),
        passwords: { ...fakePasswordHasher(), verify },
        refreshTokenTtlS: 3600,
        refreshReuseGraceS: 10,
        now: Date.now,
        logger: pino({ level: 'silent' }),
      });

    it('a login whose password check overlaps the reset commit cannot refresh', async () => {
      const email = testEmail('dbepoch');
      const password = testPassword();
      const created = await accounts.create({ email, passwordHash: `fake$${password}` });
      if (!created.ok) throw new Error('account not created');
      const accountId = created.account.id;
      const hash = await issue(accountId, new Date());

      let release: () => void = () => undefined;
      let started: () => void = () => undefined;
      const verifyStarted = new Promise<void>((resolve) => {
        started = resolve;
      });
      const auth = authWith(async (stored, candidate) => {
        started();
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return stored === `fake$${candidate}`;
      });
      const login = auth.login(email, password);
      await verifyStarted;
      await expect(tokens.consume(hash, 'fake$new', new Date())).resolves.toMatchObject({
        ok: true,
        sessionsRevoked: 0,
      });
      release();
      const result = await login;
      if (!result.ok) throw new Error('the login verified the pre-reset hash and must succeed');
      const [row] = await sessionsOf(accountId);
      expect(row).toMatchObject({ credentialsEpoch: 0, revokedAt: null });

      const fresh = authWith((stored, candidate) =>
        Promise.resolve(stored === `fake$${candidate}`),
      );
      await expect(fresh.refresh(result.session.refreshToken)).resolves.toMatchObject({
        ok: false,
        error: 'session_expired',
      });
      expect((await sessionsOf(accountId)).every((r) => r.revokedAt !== null)).toBe(true);
    });

    it('a rotation committing after the reset revoked its predecessor cannot refresh', async () => {
      const accountId = await newAccount();
      const familyId = randomUUID();
      const oldHash = randomHash();
      const expiresAt = new Date(Date.now() + HOUR_MS);
      await sessions.insert({
        tokenHash: oldHash,
        accountId,
        familyId,
        expiresAt,
        credentialsEpoch: 0,
      });
      const resetHash = await issue(accountId, new Date());

      // The rotation transaction locks the old row first; the reset's revoking UPDATE waits for
      // it and, under READ COMMITTED, never sees the successor inserted meanwhile.
      const client = new pg.Client({ connectionString: url });
      await client.connect();
      const successor = generateRefreshToken();
      try {
        await client.query('BEGIN');
        const rotated = await client.query<{ credentials_epoch: number }>(
          'UPDATE session SET rotated_at = now() WHERE token_hash = $1 RETURNING credentials_epoch',
          [oldHash],
        );
        const consume = tokens.consume(resetHash, 'fake$new', new Date());
        await new Promise((resolve) => setTimeout(resolve, 200));
        await client.query(
          'INSERT INTO session (token_hash, account_id, family_id, expires_at, credentials_epoch) VALUES ($1, $2, $3, $4, $5)',
          [
            hashRefreshToken(successor),
            accountId,
            familyId,
            expiresAt,
            rotated.rows[0]?.credentials_epoch,
          ],
        );
        await client.query('COMMIT');
        await expect(consume).resolves.toMatchObject({ ok: true });
      } finally {
        await client.end();
      }
      const successorRow = (await sessionsOf(accountId)).find(
        (row) => row.tokenHash === hashRefreshToken(successor),
      );
      // The race the epoch closes: the revoking UPDATE missed the successor.
      expect(successorRow?.revokedAt).toBeNull();
      const auth = authWith((stored, candidate) => Promise.resolve(stored === `fake$${candidate}`));
      await expect(auth.refresh(successor)).resolves.toMatchObject({
        ok: false,
        error: 'session_expired',
      });
      expect((await sessionsOf(accountId)).every((r) => r.revokedAt !== null)).toBe(true);
    });

    it('rotate copies the epoch; consume bumps the account epoch, not verification', async () => {
      const accountId = await newAccount();
      const epochOf = async () => {
        const [row] = await database.db
          .select({ epoch: schema.account.credentialsEpoch })
          .from(schema.account)
          .where(eq(schema.account.id, accountId));
        return row?.epoch;
      };
      expect(await epochOf()).toBe(0);
      const now = new Date();
      const verification = randomHash();
      await verifications.issue(
        { accountId, tokenHash: verification, expiresAt: new Date(+now + HOUR_MS) },
        now,
      );
      await verifications.consume(verification, now);
      expect(await epochOf()).toBe(0);
      await tokens.consume(await issue(accountId, now), 'p', now);
      expect(await epochOf()).toBe(1);

      const first = randomHash();
      const second = randomHash();
      await sessions.insert({
        tokenHash: first,
        accountId,
        familyId: randomUUID(),
        expiresAt: new Date(+now + HOUR_MS),
        credentialsEpoch: 1,
      });
      expect(
        await sessions.rotate(
          first,
          { tokenHash: second, expiresAt: new Date(+now + HOUR_MS) },
          now,
        ),
      ).toBe(true);
      expect((await sessions.findByHash(second))?.credentialsEpoch).toBe(1);
    });
  });

  describe('migrations 0004 and 0005', () => {
    it('apply on top of 0003 without touching existing rows', async () => {
      const schemaName = `p1_${randomBytes(6).toString('hex')}`;
      const client = new pg.Client({ connectionString: url });
      await client.connect();
      try {
        await client.query(`CREATE SCHEMA "${schemaName}"`);
        await client.query(`SET search_path TO "${schemaName}"`);
        const run = async (file: string) => {
          const text = await readFile(`${migrationsDir}/${file}`, 'utf8');
          const statements = text
            .replaceAll('"public".', `"${schemaName}".`)
            .split('--> statement-breakpoint')
            .map((statement) => statement.trim())
            .filter((statement) => statement.length > 0);
          for (const statement of statements) await client.query(statement);
        };
        const sqlFiles = (await readdir(migrationsDir))
          .filter((file) => file.endsWith('.sql'))
          .sort();
        const before0004 = sqlFiles.filter((file) => file < '0004');
        expect(sqlFiles).toContain('0004_p1_password_reset_bug_report.sql');
        expect(sqlFiles).toContain('0005_p1_credentials_epoch.sql');
        for (const file of before0004) await run(file);
        const inserted = await client.query<{ id: string }>(
          'INSERT INTO account (email, password_hash) VALUES ($1, $2) RETURNING id',
          [testEmail('pre-p1'), 'x'],
        );
        await run('0004_p1_password_reset_bug_report.sql');
        await run('0005_p1_credentials_epoch.sql');
        const after = await client.query<{
          email_verified_at: Date | null;
          version: number;
          credentials_epoch: number;
        }>('SELECT email_verified_at, version, credentials_epoch FROM account WHERE id = $1', [
          inserted.rows[0]?.id,
        ]);
        expect(after.rows).toEqual([{ email_verified_at: null, version: 1, credentials_epoch: 0 }]);
        const counts = await client.query<{ resets: number; reports: number }>(
          'SELECT (SELECT count(*)::int FROM password_reset_token) AS resets, ' +
            '(SELECT count(*)::int FROM bug_report) AS reports',
        );
        expect(counts.rows).toEqual([{ resets: 0, reports: 0 }]);
        // The FK cascades: deleting the account removes its reset tokens.
        await client.query(
          "INSERT INTO password_reset_token (token_hash, account_id, expires_at) VALUES ($1, $2, now() + interval '1 hour')",
          [randomHash(), inserted.rows[0]?.id],
        );
        await client.query('DELETE FROM account WHERE id = $1', [inserted.rows[0]?.id]);
        const left = await client.query('SELECT count(*)::int AS n FROM password_reset_token');
        expect(left.rows).toEqual([{ n: 0 }]);
      } finally {
        await client.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
        await client.end();
      }
    });
  });

  describe('HTTP flow on the Drizzle repositories', () => {
    let api: RunningApi;
    let harness: ReturnType<typeof createApiHarness>;

    beforeAll(async () => {
      harness = createApiHarness({
        passwords: fakePasswordHasher(),
        emailVerification: { required: true },
      });
      // Real wall clock: the rows get database timestamps.
      api = await startApiServer({
        ...harness.deps,
        accounts,
        sessions,
        characters: createCharacterRepository(database.db),
        emailVerifications: verifications,
        passwordResets: tokens,
        now: Date.now,
      });
    });
    afterAll(async () => {
      await api.close();
    });

    it('request -> link -> confirm: new password, verified, old session revoked', async () => {
      const call = (method: string, path: string, options = {}) =>
        request(api.baseUrl, method, path, { ip: '203.0.113.51', ...options });
      const email = testEmail('dbresetflow');
      const oldPassword = testPassword();
      expect(
        (await call('POST', API_ROUTES.register, { body: { email, password: oldPassword } }))
          .status,
      ).toBe(201);
      const login = await call('POST', API_ROUTES.login, {
        body: { email, password: oldPassword },
      });
      expect(login.status).toBe(200);
      const cookie = refreshCookieValue(login) ?? '';

      expect(
        (await call('POST', API_ROUTES.passwordResetRequest, { body: { email } })).status,
      ).toBe(204);
      const resetMail = () =>
        harness.mailer.sent.find((m) => m.kind === 'reset_password' && m.to === email);
      await vi.waitFor(() => expect(resetMail()).toBeDefined());
      const token =
        new URLSearchParams(new URL(resetMail()?.actionUrl ?? 'x:').hash.slice(1)).get('token') ??
        '';
      const account = await accounts.findByEmail(email);
      const stored = await rowsOf(account?.id ?? '');
      expect(stored.map((row) => row.tokenHash)).toEqual([hashPasswordResetToken(token)]);

      const newPassword = testPassword();
      expect(
        (
          await call('POST', API_ROUTES.passwordResetConfirm, {
            body: { token, password: newPassword },
          })
        ).status,
      ).toBe(204);
      const refresh = await call('POST', API_ROUTES.refresh, { refreshCookie: cookie, csrf: true });
      expect(refresh.status).toBe(401);
      expect(
        (await call('POST', API_ROUTES.login, { body: { email, password: oldPassword } })).status,
      ).toBe(401);
      const fresh = await call('POST', API_ROUTES.login, {
        body: { email, password: newPassword },
      });
      expect(fresh.status).toBe(200);
      expect(fresh.body).toMatchObject({ account: { email, emailVerified: true } });
      const again = await call('POST', API_ROUTES.passwordResetConfirm, {
        body: { token, password: testPassword() },
      });
      expect(again.body).toEqual(httpErrorBody('reset_token_invalid'));
    });
  });
});
