/**
 * M4.1 e-mail verification on PostgreSQL (docs/milestones/M4.1.md §4, §13.1): the Drizzle token
 * repository (incl. a concurrent double consume), the migration leaving existing accounts
 * unverified, and the HTTP flow end to end on the Drizzle repositories. Needs a disposable
 * PostgreSQL: `DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`.
 */
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  API_ROUTES,
  CharacterListResponseSchema,
  httpErrorBody,
  SessionResponseSchema,
} from '@ronnage/protocol';
import { eq } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashVerificationToken } from '../src/auth/email-verification';
import type { AccountRepository, EmailVerificationRepository } from '../src/auth/types';
import {
  createAccountRepository,
  createCharacterRepository,
  createDatabase,
  createEmailVerificationRepository,
  createSessionRepository,
  type Database,
  schema,
} from '../src/persistence';
import {
  createApiHarness,
  fakePasswordHasher,
  request,
  type RunningApi,
  startApiServer,
  testEmail,
  testPassword,
} from './support-http';

const url = process.env.DATABASE_URL;
const migrationsDir = fileURLToPath(new URL('../drizzle', import.meta.url));
const HOUR_MS = 3_600_000;

/** A random hash-shaped value (the repository only ever sees hashes). */
function randomHash(): string {
  return hashVerificationToken(randomBytes(32).toString('base64url'));
}

describe.skipIf(!url)('email verification on PostgreSQL', () => {
  let database: Database;
  let accounts: AccountRepository;
  let tokens: EmailVerificationRepository;

  beforeAll(async () => {
    database = createDatabase(url ?? '');
    await database.migrate(migrationsDir);
    accounts = createAccountRepository(database.db);
    tokens = createEmailVerificationRepository(database.db);
  });
  afterAll(async () => {
    await database.close();
  });

  async function newAccount(): Promise<string> {
    const created = await accounts.create({ email: testEmail('dbverify'), passwordHash: 'x' });
    if (!created.ok) throw new Error('account not created');
    expect(created.account.emailVerifiedAt).toBeNull();
    return created.account.id;
  }

  const rowsOf = (accountId: string) =>
    database.db
      .select()
      .from(schema.emailVerificationToken)
      .where(eq(schema.emailVerificationToken.accountId, accountId));

  const versionOf = async (accountId: string) => {
    const [row] = await database.db
      .select({ version: schema.account.version })
      .from(schema.account)
      .where(eq(schema.account.id, accountId));
    return row?.version;
  };

  describe('Drizzle EmailVerificationRepository', () => {
    it('issue supersedes unused links and keeps used ones', async () => {
      const accountId = await newAccount();
      const now = new Date();
      const used = randomHash();
      await tokens.issue({ accountId, tokenHash: used, expiresAt: new Date(+now + HOUR_MS) }, now);
      await expect(tokens.consume(used, now)).resolves.toEqual({ ok: true, accountId });

      const first = randomHash();
      const second = randomHash();
      await tokens.issue({ accountId, tokenHash: first, expiresAt: new Date(+now + HOUR_MS) }, now);
      await tokens.issue(
        { accountId, tokenHash: second, expiresAt: new Date(+now + HOUR_MS) },
        now,
      );
      const hashes = (await rowsOf(accountId)).map((row) => row.tokenHash).sort();
      expect(hashes).toEqual([used, second].sort());
      await expect(tokens.consume(first, now)).resolves.toEqual({ ok: false, reason: 'not_found' });
      await expect(tokens.consume(used, now)).resolves.toEqual({
        ok: false,
        reason: 'used',
        accountId,
      });
    });

    it('consume verifies once (version + 1) and deletes the other unused tokens', async () => {
      const accountId = await newAccount();
      const now = new Date();
      const hash = randomHash();
      await tokens.issue({ accountId, tokenHash: hash, expiresAt: new Date(+now + HOUR_MS) }, now);
      // A second unused row (as if another process issued one concurrently).
      const other = randomHash();
      await database.db.insert(schema.emailVerificationToken).values({
        tokenHash: other,
        accountId,
        expiresAt: new Date(+now + HOUR_MS),
      });
      expect(await tokens.hasActiveToken(accountId, now)).toBe(true);
      const versionBefore = await versionOf(accountId);

      await expect(tokens.consume(hash, now)).resolves.toEqual({ ok: true, accountId });
      const account = await accounts.findById(accountId);
      expect(account?.emailVerifiedAt?.getTime()).toBe(now.getTime());
      expect(await versionOf(accountId)).toBe((versionBefore ?? 0) + 1);
      const rows = await rowsOf(accountId);
      expect(rows.map((row) => row.tokenHash)).toEqual([hash]);
      expect(rows[0]?.usedAt?.getTime()).toBe(now.getTime());
      expect(await tokens.hasActiveToken(accountId, now)).toBe(false);

      // A later consume of a fresh token neither overwrites the time nor bumps the version.
      const later = new Date(+now + 1_000);
      const again = randomHash();
      await tokens.issue(
        { accountId, tokenHash: again, expiresAt: new Date(+later + HOUR_MS) },
        later,
      );
      await expect(tokens.consume(again, later)).resolves.toEqual({ ok: true, accountId });
      expect((await accounts.findById(accountId))?.emailVerifiedAt?.getTime()).toBe(now.getTime());
      expect(await versionOf(accountId)).toBe((versionBefore ?? 0) + 1);
    });

    it('expires at expires_at (<= now) and reports unknown tokens', async () => {
      const accountId = await newAccount();
      const now = new Date();
      const hash = randomHash();
      const expiresAt = new Date(+now + HOUR_MS);
      await tokens.issue({ accountId, tokenHash: hash, expiresAt }, now);
      expect(await tokens.hasActiveToken(accountId, new Date(+expiresAt - 1))).toBe(true);
      expect(await tokens.hasActiveToken(accountId, expiresAt)).toBe(false);
      await expect(tokens.consume(hash, expiresAt)).resolves.toEqual({
        ok: false,
        reason: 'expired',
        accountId,
      });
      expect((await accounts.findById(accountId))?.emailVerifiedAt).toBeNull();
      await expect(tokens.consume(randomHash(), now)).resolves.toEqual({
        ok: false,
        reason: 'not_found',
      });
      expect(await tokens.hasActiveToken('not-a-uuid', now)).toBe(false);
    });

    it('two concurrent consumes of one token: exactly one ok, the other used', async () => {
      for (let round = 0; round < 5; round += 1) {
        const accountId = await newAccount();
        const now = new Date();
        const hash = randomHash();
        await tokens.issue(
          { accountId, tokenHash: hash, expiresAt: new Date(+now + HOUR_MS) },
          now,
        );
        const versionBefore = await versionOf(accountId);
        const results = await Promise.all([tokens.consume(hash, now), tokens.consume(hash, now)]);
        expect(results.filter((result) => result.ok)).toEqual([{ ok: true, accountId }]);
        expect(results.filter((result) => !result.ok)).toEqual([
          { ok: false, reason: 'used', accountId },
        ]);
        expect(await versionOf(accountId)).toBe((versionBefore ?? 0) + 1);
      }
    });
  });

  describe('migration 0002', () => {
    it('leaves accounts that existed before it unverified', async () => {
      const schemaName = `m41_${randomBytes(6).toString('hex')}`;
      const client = new pg.Client({ connectionString: url });
      await client.connect();
      try {
        await client.query(`CREATE SCHEMA "${schemaName}"`);
        await client.query(`SET search_path TO "${schemaName}"`);
        const run = async (file: string) => {
          const text = await readFile(`${migrationsDir}/${file}`, 'utf8');
          // Self-contained copy: point the generated "public". references at the test schema.
          const statements = text
            .replaceAll('"public".', `"${schemaName}".`)
            .split('--> statement-breakpoint')
            .map((statement) => statement.trim())
            .filter((statement) => statement.length > 0);
          for (const statement of statements) await client.query(statement);
        };
        await run('0000_init.sql');
        await run('0001_m1_auth_characters.sql');
        const inserted = await client.query<{ id: string }>(
          'INSERT INTO account (email, password_hash) VALUES ($1, $2) RETURNING id',
          [testEmail('premigration'), 'x'],
        );
        await run('0002_m4_1_email_verification.sql');
        const after = await client.query<{ email_verified_at: Date | null; version: number }>(
          'SELECT email_verified_at, version FROM account WHERE id = $1',
          [inserted.rows[0]?.id],
        );
        expect(after.rows).toEqual([{ email_verified_at: null, version: 1 }]);
        const tokenTable = await client.query(
          'SELECT count(*)::int AS n FROM email_verification_token',
        );
        expect(tokenTable.rows).toEqual([{ n: 0 }]);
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
        sessions: createSessionRepository(database.db),
        characters: createCharacterRepository(database.db),
        emailVerifications: tokens,
        now: Date.now,
      });
    });
    afterAll(async () => {
      await api.close();
    });

    it('register -> 403 -> verify link -> characters', async () => {
      const call = (method: string, path: string, options = {}) =>
        request(api.baseUrl, method, path, { ip: '203.0.113.41', ...options });
      const email = testEmail('dbflow');
      const password = testPassword();

      expect((await call('POST', API_ROUTES.register, { body: { email, password } })).status).toBe(
        201,
      );
      const login = await call('POST', API_ROUTES.login, { body: { email, password } });
      const session = SessionResponseSchema.parse(login.body);
      expect(session.account.emailVerified).toBe(false);
      // The registration link is live: login sent nothing.
      expect(harness.mailer.sent.filter((m) => m.to === email)).toHaveLength(1);

      const bearer = session.accessToken;
      const blocked = await call('GET', API_ROUTES.characters, { bearer });
      expect(blocked.status).toBe(403);
      expect(blocked.body).toEqual(httpErrorBody('email_not_verified'));

      const link = harness.mailer.sent.find((m) => m.to === email)?.actionUrl ?? '';
      const token = new URLSearchParams(new URL(link).hash.slice(1)).get('token') ?? '';
      const stored = await rowsOf(session.account.id);
      expect(stored.map((row) => row.tokenHash)).toEqual([hashVerificationToken(token)]);

      expect((await call('POST', API_ROUTES.verifyEmail, { body: { token } })).body).toEqual({
        status: 'verified',
      });
      expect((await call('POST', API_ROUTES.verifyEmail, { body: { token } })).body).toEqual({
        status: 'already_verified',
      });
      const list = await call('GET', API_ROUTES.characters, { bearer });
      expect(list.status).toBe(200);
      expect(CharacterListResponseSchema.parse(list.body).characters).toEqual([]);
      const me = await call('GET', API_ROUTES.me, { bearer });
      expect(me.body).toMatchObject({ account: { email, emailVerified: true } });
    });
  });
});
