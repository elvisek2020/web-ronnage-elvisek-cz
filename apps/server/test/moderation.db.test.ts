/**
 * M4.7 moderation on PostgreSQL (docs/milestones/M4.7.md §4, §8, §12.1, ADR 0024): the Drizzle
 * repository against the shared contract cases, migration 0006 on top of 0005, the role CHECK,
 * the append-only GM audit (trigger, SQLSTATE 42501), bans (sessions revoked, login refused,
 * GREATEST), transactions (a failing audit insert rolls the sanction back), reports and the
 * operator CLI end to end (the real entry point through tsx). Needs a disposable PostgreSQL:
 * `DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`.
 */
import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { characterNameKey } from '@ronnage/shared';
import { and, asc, eq, sql } from 'drizzle-orm';
import pg from 'pg';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateRefreshToken, hashRefreshToken } from '../src/auth/refresh';
import { createAuthService } from '../src/auth/service';
import { createAccessTokenService } from '../src/auth/tokens';
import type { AccountRepository, SessionRepository } from '../src/auth/types';
import { createGuestDoor } from '../src/guests/door';
import { guestEmail } from '../src/guests/types';
import {
  PERMANENT_BAN_UNTIL,
  type ModerationAdminRepository,
  type PlayerReportRecord,
} from '../src/moderation/types';
import {
  createAccountRepository,
  createDatabase,
  createModerationRepository,
  createSessionRepository,
  type Database,
  loadGuestsOpen,
  saveGuestsOpen,
  schema,
} from '../src/persistence';
import { MODERATION_STATUS_MAX_IDS } from '../src/persistence/moderation';
import { ambiguousIds, futureBase } from './bug-report-cases';
import {
  auditInput,
  caseNow,
  describeModerationRepository,
  muteInput,
  playerReportInput,
  randomNameKey,
} from './moderation-repository-cases';
import { fakePasswordHasher, TEST_JWT_SECRET, testEmail, testPassword } from './support-http';

const url = process.env.DATABASE_URL;
const migrationsDir = fileURLToPath(new URL('../drizzle', import.meta.url));
const SERVER_DIR = fileURLToPath(new URL('..', import.meta.url));
const DAY_MS = 24 * 3600 * 1000;
const MINUTE_MS = 60_000;

/** SQLSTATE of a pg error, also when drizzle wrapped it (`cause`). */
function sqlState(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && typeof current === 'object' && current !== null; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string') return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected the promise to reject');
}

describe.skipIf(!url)('moderation on PostgreSQL', () => {
  let database: Database;
  let accounts: AccountRepository;
  let sessions: SessionRepository;
  let repo: ModerationAdminRepository;

  beforeAll(async () => {
    database = createDatabase(url ?? '');
    await database.migrate(migrationsDir);
    accounts = createAccountRepository(database.db);
    sessions = createSessionRepository(database.db);
    repo = createModerationRepository(database.db);
    // "Newest first" cases insert rows ~100 years ahead (futureBase); drop those of earlier runs.
    // No real report is ever created in the future, so this never touches real data.
    await database.db
      .delete(schema.playerReport)
      .where(sql`${schema.playerReport.createdAt} > now() + interval '50 years'`);
  });
  afterAll(async () => {
    await database.close();
  });

  async function newAccount(email = testEmail('dbmod'), passwordHash = 'x'): Promise<string> {
    const created = await accounts.create({ email, passwordHash });
    if (!created.ok) throw new Error('account not created');
    return created.account.id;
  }

  /** A character with the given name (letters only) owned by the account; returns its id. */
  async function newCharacter(
    accountId: string,
    name: string,
    options: { level?: number; classId?: string } = {},
  ): Promise<string> {
    const [row] = await database.db
      .insert(schema.character)
      .values({
        accountId,
        name,
        nameKey: characterNameKey(name),
        classId: options.classId ?? 'class.warden',
        level: options.level ?? 1,
        zoneId: 'zone.test',
        x: 1,
        z: 2,
        hp: 10,
        mp: 5,
      })
      .returning({ id: schema.character.id });
    if (!row) throw new Error('character not created');
    return row.id;
  }

  const capitalized = (key: string) => key.charAt(0).toUpperCase() + key.slice(1);

  const accountRow = async (accountId: string) => {
    const [row] = await database.db
      .select()
      .from(schema.account)
      .where(eq(schema.account.id, accountId));
    if (!row) throw new Error('account row missing');
    return row;
  };

  async function reportsOf(reporterAccountId: string): Promise<PlayerReportRecord[]> {
    const rows = await database.db
      .select({ id: schema.playerReport.id })
      .from(schema.playerReport)
      .where(eq(schema.playerReport.reporterAccountId, reporterAccountId))
      .orderBy(asc(schema.playerReport.createdAt), asc(schema.playerReport.id));
    const records: PlayerReportRecord[] = [];
    for (const row of rows) {
      const [record] = await repo.findReportsByReference(row.id);
      if (record) records.push(record);
    }
    return records;
  }

  describeModerationRepository('Drizzle ModerationRepository (contract cases)', () =>
    Promise.resolve({
      repo,
      newAccount: () => newAccount(),
      missingAccountId: () => Promise.resolve(randomUUID()),
      async setRole(accountId, role) {
        await database.db
          .update(schema.account)
          .set({ role })
          .where(eq(schema.account.id, accountId));
      },
      async setBannedUntil(accountId, until) {
        await database.db
          .update(schema.account)
          .set({ bannedUntil: until })
          .where(eq(schema.account.id, accountId));
      },
      async addCharacterNameKey(accountId, nameKey) {
        await newCharacter(accountId, capitalized(nameKey));
      },
      async deleteCharacterNameKey(accountId, nameKey) {
        await database.db
          .update(schema.character)
          .set({ deletedAt: new Date() })
          .where(
            and(eq(schema.character.accountId, accountId), eq(schema.character.nameKey, nameKey)),
          );
      },
      addCharacter: (accountId, name, options) => newCharacter(accountId, name, options),
      async storedBannedUntil(accountId) {
        return (await accountRow(accountId)).bannedUntil;
      },
      async auditFor(targetAccountId) {
        return (await repo.listAudit({ limit: 500, targetAccountId })).reverse();
      },
      async sanctionsOf(accountId) {
        return (await repo.listSanctions(accountId)).reverse();
      },
      reportsOf,
      async resolveReport(id, status, at) {
        await database.db
          .update(schema.playerReport)
          .set({ status, resolvedAt: at, resolvedBy: 'cli:test' })
          .where(eq(schema.playerReport.id, id));
      },
    }),
  );

  describe('migration 0006', () => {
    it('applies on top of 0005: existing accounts become players, the audit trigger works', async () => {
      const schemaName = `m47_${randomBytes(6).toString('hex')}`;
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
        expect(sqlFiles).toContain('0005_p1_credentials_epoch.sql');
        expect(sqlFiles).toContain('0006_m4_7_chat_moderation.sql');
        for (const file of sqlFiles.filter((name) => name < '0006')) await run(file);
        const inserted = await client.query<{ id: string }>(
          'INSERT INTO account (email, password_hash, banned_until) VALUES ($1, $2, $3) RETURNING id',
          [testEmail('pre-m47'), 'x', new Date('2030-01-01T00:00:00Z')],
        );
        const id = inserted.rows[0]?.id;
        await run('0006_m4_7_chat_moderation.sql');

        const after = await client.query<{ role: string; banned_until: Date; version: number }>(
          'SELECT role, banned_until, version FROM account WHERE id = $1',
          [id],
        );
        expect(after.rows).toEqual([
          { role: 'player', banned_until: new Date('2030-01-01T00:00:00Z'), version: 1 },
        ]);
        const counts = await client.query(
          'SELECT (SELECT count(*)::int FROM account_block) AS blocks, ' +
            '(SELECT count(*)::int FROM account_sanction) AS sanctions, ' +
            '(SELECT count(*)::int FROM player_report) AS reports, ' +
            '(SELECT count(*)::int FROM gm_audit) AS audit',
        );
        expect(counts.rows).toEqual([{ blocks: 0, sanctions: 0, reports: 0, audit: 0 }]);
        expect(
          sqlState(
            await rejection(client.query("UPDATE account SET role = 'root' WHERE id = $1", [id])),
          ),
        ).toBe('23514');

        await client.query(
          "INSERT INTO gm_audit (source, actor_label, command, result) VALUES ('cli', 'cli', 'role', 'ok')",
        );
        expect(sqlState(await rejection(client.query("UPDATE gm_audit SET result = 'x'")))).toBe(
          '42501',
        );
        expect(sqlState(await rejection(client.query('DELETE FROM gm_audit')))).toBe('42501');
        expect(sqlState(await rejection(client.query('TRUNCATE gm_audit')))).toBe('42501');
        const left = await client.query('SELECT count(*)::int AS n FROM gm_audit');
        expect(left.rows).toEqual([{ n: 1 }]);
      } finally {
        await client.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
        await client.end();
      }
    });
  });

  describe('account.role', () => {
    it('defaults to player; the CHECK refuses unknown roles', async () => {
      const id = await newAccount();
      expect((await accountRow(id)).role).toBe('player');
      const error = await rejection(
        database.db
          .update(schema.account)
          .set({ role: 'root' as never })
          .where(eq(schema.account.id, id)),
      );
      expect(sqlState(error)).toBe('23514');
      expect(await repo.roleOf(id)).toBe('player');
    });

    it('setRole returns the previous role and audits in the same transaction', async () => {
      const id = await newAccount();
      const audit = auditInput({ command: 'role', targetAccountId: id, params: { role: 'gm' } });
      expect(await repo.setRole(id, 'gm', audit)).toBe('player');
      expect(await repo.setRole(id, 'admin', { ...audit, params: { role: 'admin' } })).toBe('gm');
      expect(await repo.roleOf(id)).toBe('admin');
      expect((await accountRow(id)).version).toBe(3);
      const rows = await repo.listAudit({ limit: 10, targetAccountId: id });
      expect(rows.map((row) => row.params)).toEqual([{ role: 'admin' }, { role: 'gm' }]);

      const missing = randomUUID();
      expect(await repo.setRole(missing, 'gm', { ...audit, targetAccountId: missing })).toBeNull();
      expect(await repo.listAudit({ limit: 10, targetAccountId: missing })).toEqual([]);
      expect(await repo.setRole('not-a-uuid', 'gm', audit)).toBeNull();
    });

    it('a failing audit insert rolls the role change back', async () => {
      const id = await newAccount();
      const broken = auditInput({ source: 'web' as never, targetAccountId: id });
      expect(sqlState(await rejection(repo.setRole(id, 'gm', broken)))).toBe('23514');
      expect(await repo.roleOf(id)).toBe('player');
    });
  });

  describe('gm_audit', () => {
    it('is append-only: UPDATE, DELETE and TRUNCATE fail with SQLSTATE 42501', async () => {
      const target = await newAccount();
      const record = await repo.appendAudit(
        auditInput({ targetAccountId: target, command: 'kick' }),
        new Date(),
      );
      const client = new pg.Client({ connectionString: url });
      await client.connect();
      try {
        await client.query("SET lock_timeout = '10s'");
        const update = client.query("UPDATE gm_audit SET result = 'tampered' WHERE id = $1", [
          record.id,
        ]);
        expect(sqlState(await rejection(update))).toBe('42501');
        const remove = client.query('DELETE FROM gm_audit WHERE id = $1', [record.id]);
        expect(sqlState(await rejection(remove))).toBe('42501');
        expect(sqlState(await rejection(client.query('TRUNCATE gm_audit')))).toBe('42501');
      } finally {
        await client.end();
      }
      const error = await rejection(
        database.db.delete(schema.gmAudit).where(eq(schema.gmAudit.id, record.id)),
      );
      expect(sqlState(error)).toBe('42501');
      expect(await repo.listAudit({ limit: 5, targetAccountId: target })).toEqual([record]);
    });

    it('deleting an account keeps its audit rows but cascades blocks, sanctions and reports', async () => {
      const gm = await newAccount();
      const target = await newAccount();
      const other = await newAccount();
      const now = new Date();
      await repo.mute(
        muteInput(target, null, { by: { accountId: gm, label: 'gm:Strážce' } }),
        auditInput({
          source: 'game',
          actorAccountId: gm,
          actorRole: 'gm',
          targetAccountId: target,
        }),
        now,
      );
      await repo.block(
        {
          accountId: target,
          blockedAccountId: other,
          blockedName: 'Jiny',
          blockedNameKey: randomNameKey(),
        },
        100,
        now,
      );
      await repo.insertReport(playerReportInput(target, other), now);
      await repo.insertReport(playerReportInput(other, target), now);

      await database.db.delete(schema.account).where(eq(schema.account.id, target));
      expect(await repo.listAudit({ limit: 5, targetAccountId: target })).toHaveLength(1);
      expect(await repo.listSanctions(target)).toEqual([]);
      expect(await repo.listBlocks(target)).toEqual([]);
      expect(await reportsOf(other)).toEqual([]);
      expect(await reportsOf(target)).toEqual([]);

      // The GM's account going away keeps the audit row and the sanction's label (SET NULL).
      const victim = await newAccount();
      const sanction = await repo.mute(
        muteInput(victim, null, { by: { accountId: gm, label: 'gm:Strážce' } }),
        auditInput({ source: 'game', actorAccountId: gm, targetAccountId: victim }),
        now,
      );
      await database.db.delete(schema.account).where(eq(schema.account.id, gm));
      const [kept] = await repo.listSanctions(victim);
      expect(kept).toMatchObject({
        id: sanction.id,
        createdByAccountId: null,
        createdByLabel: 'gm:Strážce',
      });
      expect(await repo.listAudit({ limit: 5, actorAccountId: gm })).toHaveLength(2);
    });

    it('listAudit filters by actor and target, newest first, limited', async () => {
      const actor = await newAccount();
      const target = await newAccount();
      const rows = [];
      for (const command of ['kick', 'mute', 'unmute']) {
        rows.push(
          await repo.appendAudit(
            auditInput({ source: 'game', actorAccountId: actor, targetAccountId: target, command }),
            new Date(),
          ),
        );
      }
      expect(
        (await repo.listAudit({ limit: 2, actorAccountId: actor })).map((r) => r.command),
      ).toEqual(['unmute', 'mute']);
      expect(
        await repo.listAudit({ limit: 10, actorAccountId: actor, targetAccountId: target }),
      ).toEqual([...rows].reverse());
      expect(await repo.listAudit({ limit: 10, targetAccountId: 'junk' })).toEqual([]);
    });
  });

  // G1 (ADR 0098).
  it('joinProfile tells the door who is a guest; the switch of the staff is one row', async () => {
    const door = createGuestDoor({ max: 1 });
    const withDoor = createModerationRepository(database.db, door);
    const [guest, player] = [randomUUID(), await newAccount()];
    await database.db
      .insert(schema.account)
      .values({ id: guest, email: guestEmail(guest), passwordHash: '!', kind: 'guest' });
    for (const id of [guest, player]) await withDoor.joinProfile(id, new Date());
    expect([door.isGuest(guest), door.isGuest(player)]).toEqual([true, false]);

    // The staff has to see who is one: for him every ban is final.
    const key = randomNameKey('host');
    await newCharacter(guest, capitalized(key));
    expect(await withDoor.findCharacterAccount(key, new Date())).toMatchObject({ guest: true });

    await database.db.delete(schema.guestControl);
    expect(await loadGuestsOpen(database.db)).toBe(true);
    const save = saveGuestsOpen(database.db);
    for (const open of [false, true, false]) {
      await save(open, 'gm:Dozorce', new Date());
      expect(await loadGuestsOpen(database.db)).toBe(open);
    }
    await database.db.delete(schema.guestControl);
    await database.db.delete(schema.account).where(eq(schema.account.id, guest));
  });

  describe('sanctions', () => {
    it('ban: sanction + banned_until, every session revoked, login refused; GREATEST; unban', async () => {
      const email = testEmail('dbban');
      const password = testPassword();
      const id = await newAccount(email, `fake$${password}`);
      const auth = createAuthService({
        accounts,
        sessions,
        tokens: createAccessTokenService({ secret: TEST_JWT_SECRET, ttlS: 900, now: Date.now }),
        passwords: fakePasswordHasher(),
        refreshTokenTtlS: 3600,
        refreshReuseGraceS: 10,
        now: Date.now,
        logger: pino({ level: 'silent' }),
      });
      const login = await auth.login(email, password);
      expect(login.ok).toBe(true);
      const extra = hashRefreshToken(generateRefreshToken());
      await sessions.insert({
        tokenHash: extra,
        accountId: id,
        familyId: randomUUID(),
        expiresAt: new Date(Date.now() + DAY_MS),
        credentialsEpoch: 0,
      });
      const bystander = await newAccount();
      const bystanderToken = hashRefreshToken(generateRefreshToken());
      await sessions.insert({
        tokenHash: bystanderToken,
        accountId: bystander,
        familyId: randomUUID(),
        expiresAt: new Date(Date.now() + DAY_MS),
        credentialsEpoch: 0,
      });

      const now = new Date();
      const by = { accountId: null, label: 'cli:test' };
      const weekBan = await repo.ban(
        {
          accountId: id,
          kind: 'ban',
          reason: 'Podvody',
          expiresAt: new Date(+now + 7 * DAY_MS),
          by,
        },
        auditInput({ command: 'ban', targetAccountId: id, params: { days: 7 } }),
        now,
      );
      expect(weekBan).toMatchObject({ kind: 'ban', reason: 'Podvody', revokedAt: null });
      expect((await accountRow(id)).bannedUntil?.getTime()).toBe(+now + 7 * DAY_MS);
      const revoked = await database.db
        .select({ revokedAt: schema.session.revokedAt })
        .from(schema.session)
        .where(eq(schema.session.accountId, id));
      expect(revoked.length).toBeGreaterThanOrEqual(2);
      for (const row of revoked) expect(row.revokedAt?.getTime()).toBe(now.getTime());
      expect((await sessions.findByHash(bystanderToken))?.revokedAt).toBeNull();
      expect(await auth.login(email, password)).toEqual({ ok: false, error: 'account_banned' });
      expect((await repo.joinProfile(id, now))?.bannedUntil?.getTime()).toBe(+now + 7 * DAY_MS);

      // Permanent, then a shorter one: banned_until only ever grows.
      await repo.ban(
        { accountId: id, kind: 'ban', reason: null, expiresAt: null, by },
        auditInput({ command: 'ban', targetAccountId: id }),
        now,
      );
      expect((await accountRow(id)).bannedUntil).toEqual(PERMANENT_BAN_UNTIL);
      await repo.ban(
        { accountId: id, kind: 'ban', reason: null, expiresAt: new Date(+now + DAY_MS), by },
        auditInput({ command: 'ban', targetAccountId: id }),
        now,
      );
      expect((await accountRow(id)).bannedUntil).toEqual(PERMANENT_BAN_UNTIL);

      const unbanAt = new Date(+now + MINUTE_MS);
      expect(
        await repo.unban(
          id,
          { accountId: null, label: 'cli:ops' },
          auditInput({ command: 'unban', targetAccountId: id }),
          unbanAt,
        ),
      ).toBe(3);
      expect((await accountRow(id)).bannedUntil).toBeNull();
      const history = await repo.listSanctions(id);
      expect(history).toHaveLength(3);
      for (const sanction of history) {
        expect(sanction).toMatchObject({ revokedByLabel: 'cli:ops', version: 2 });
      }
      expect((await auth.login(email, password)).ok).toBe(true);
      expect(
        (await repo.listAudit({ limit: 10, targetAccountId: id })).map((r) => r.command),
      ).toEqual(['unban', 'ban', 'ban', 'ban']);
    });

    it('a failing audit insert rolls back mute and ban (no sanction, no ban, sessions intact)', async () => {
      const id = await newAccount();
      const token = hashRefreshToken(generateRefreshToken());
      await sessions.insert({
        tokenHash: token,
        accountId: id,
        familyId: randomUUID(),
        expiresAt: new Date(Date.now() + DAY_MS),
        credentialsEpoch: 0,
      });
      const broken = auditInput({ source: 'web' as never, targetAccountId: id });
      const now = new Date();
      expect(sqlState(await rejection(repo.mute(muteInput(id, null), broken, now)))).toBe('23514');
      expect(
        sqlState(
          await rejection(
            repo.ban(
              {
                accountId: id,
                kind: 'ban',
                reason: null,
                expiresAt: null,
                by: muteInput(id, null).by,
              },
              broken,
              now,
            ),
          ),
        ),
      ).toBe('23514');
      expect(await repo.listSanctions(id)).toEqual([]);
      expect((await accountRow(id)).bannedUntil).toBeNull();
      expect((await sessions.findByHash(token))?.revokedAt).toBeNull();
      await expect(
        repo.ban(muteInput(id, null), auditInput({ targetAccountId: id }), now),
      ).rejects.toThrow(RangeError);
    });

    it('listSanctions newest first; statuses refuses more than 1000 ids and skips junk', async () => {
      const id = await newAccount();
      const audit = auditInput({ targetAccountId: id });
      const first = await repo.mute(muteInput(id, caseNow(MINUTE_MS)), audit, caseNow());
      const second = await repo.mute(muteInput(id, null), audit, caseNow(1000));
      expect((await repo.listSanctions(id)).map((s) => s.id)).toEqual([second.id, first.id]);
      expect(await repo.listSanctions('junk')).toEqual([]);
      const tooMany = Array.from({ length: MODERATION_STATUS_MAX_IDS + 1 }, () => randomUUID());
      await expect(repo.statuses(tooMany, new Date())).rejects.toThrow(RangeError);
      expect(
        (await repo.statuses(['junk', id, id], caseNow())).map((s) => [s.accountId, s.mute]),
      ).toEqual([[id, { until: null }]]);
    });
  });

  describe('targets and blocks', () => {
    it('resolveTarget: character name (any case), e-mail (any case), account id; labels never show e-mails', async () => {
      const email = testEmail('dbtarget');
      const id = await newAccount(email);
      const name = capitalized(randomNameKey('cil'));
      const characterId = await newCharacter(id, name);
      expect(await repo.resolveTarget({ kind: 'character', name: name.toUpperCase() })).toEqual({
        accountId: id,
        label: name,
        characterId,
      });
      const byEmail = await repo.resolveTarget({ kind: 'email', email: email.toUpperCase() });
      expect(byEmail).toEqual({
        accountId: id,
        label: `account:${id.slice(0, 8)}`,
        characterId: null,
      });
      expect(await repo.resolveTarget({ kind: 'account', accountId: id.toUpperCase() })).toEqual(
        byEmail,
      );
      expect(await repo.resolveTarget({ kind: 'character', name: randomNameKey() })).toBeNull();
      expect(await repo.resolveTarget({ kind: 'email', email: testEmail('nobody') })).toBeNull();
      expect(await repo.resolveTarget({ kind: 'account', accountId: randomUUID() })).toBeNull();
      expect(await repo.resolveTarget({ kind: 'account', accountId: 'junk' })).toBeNull();
    });

    it('the not-self CHECK refuses a self block', async () => {
      const id = await newAccount();
      const error = await rejection(
        repo.block(
          { accountId: id, blockedAccountId: id, blockedName: 'Ja', blockedNameKey: 'ja' },
          100,
          new Date(),
        ),
      );
      expect(sqlState(error)).toBe('23514');
    });
  });

  describe('player reports', () => {
    it('list newest first with a status filter; resolve is guarded by version', async () => {
      const reporter = await newAccount();
      const target = await newAccount();
      const base = futureBase();
      const a = await repo.insertReport(playerReportInput(reporter, target), new Date(base));
      const b = await repo.insertReport(
        playerReportInput(reporter, target),
        new Date(base + MINUTE_MS),
      );
      const c = await repo.insertReport(
        playerReportInput(reporter, target),
        new Date(base + 2 * MINUTE_MS),
      );
      const at = new Date(base + 3 * MINUTE_MS);
      expect(await repo.resolveReport(b.id, 'actioned', 'Umlčeno', 'cli:ops', 1, at)).toBe(true);
      expect(await repo.resolveReport(b.id, 'dismissed', null, 'cli:ops', 1, at)).toBe(false);
      expect(await repo.resolveReport(randomUUID(), 'dismissed', null, 'cli', 1, at)).toBe(false);
      expect(await repo.resolveReport('junk', 'dismissed', null, 'cli', 1, at)).toBe(false);
      expect((await repo.findReportsByReference(b.id))[0]).toMatchObject({
        status: 'actioned',
        resolvedBy: 'cli:ops',
        resolutionNote: 'Umlčeno',
        resolvedAt: at,
        version: 2,
      });
      expect((await repo.listReports({ limit: 2 })).map((r) => r.id)).toEqual([c.id, b.id]);
      expect((await repo.listReports({ status: 'new', limit: 2 })).map((r) => r.id)).toEqual([
        c.id,
        a.id,
      ]);
      expect((await repo.listReports({ status: 'actioned', limit: 1 })).map((r) => r.id)).toEqual([
        b.id,
      ]);
    });

    it('findReportsByReference: prefix (any case), junk → [], two rows when ambiguous', async () => {
      const reporter = await newAccount();
      const record = await repo.insertReport(playerReportInput(reporter, reporter), new Date());
      expect((await repo.findReportsByReference(record.id.slice(0, 8).toUpperCase()))[0]?.id).toBe(
        record.id,
      );
      expect(await repo.findReportsByReference('%%%%%%%%')).toEqual([]);
      expect(await repo.findReportsByReference(record.id.slice(0, 7))).toEqual([]);
      const { prefix, ids } = ambiguousIds();
      for (const id of ids) {
        await database.db.insert(schema.playerReport).values({
          id,
          reporterAccountId: reporter,
          targetAccountId: reporter,
          targetName: 'Dvojnik',
          category: 'other',
        });
      }
      expect((await repo.findReportsByReference(prefix)).map((r) => r.id).sort()).toEqual(
        [...ids].sort(),
      );
    });

    it('the category CHECK refuses unknown categories; jsonb context round-trips exactly', async () => {
      const reporter = await newAccount();
      const error = await rejection(
        repo.insertReport(
          playerReportInput(reporter, reporter, { category: 'rude' as never }),
          new Date(),
        ),
      );
      expect(sqlState(error)).toBe('23514');
      const context = [
        {
          ts: 1_766_300_000_123,
          channel: 'zone' as const,
          from: 'Ábel',
          text: 'Žluťoučký \\ "kůň" 🐎',
        },
      ];
      const record = await repo.insertReport(
        playerReportInput(reporter, reporter, { context }),
        new Date(),
      );
      expect((await repo.findReportsByReference(record.id))[0]?.context).toEqual(context);
    });
  });

  describe('moderation CLI end to end (tsx entry point)', () => {
    const cli = (...args: string[]) => {
      const result = spawnSync('node_modules/.bin/tsx', ['src/cli/moderation.ts', ...args], {
        cwd: SERVER_DIR,
        encoding: 'utf8',
        env: { ...process.env, DATABASE_URL: url },
        timeout: 60_000,
      });
      return { code: result.status, out: result.stdout, err: result.stderr };
    };

    it('role, mute, sanctions, ban, unban, audit and reports against the database', async () => {
      const email = testEmail('dbcli');
      const id = await newAccount(email);
      const name = capitalized(randomNameKey('cli'));
      await newCharacter(id, name);
      const outputs: string[] = [];
      const ok = (...args: string[]) => {
        const result = cli(...args);
        outputs.push(result.out, result.err);
        expect(result.code, `${args.join(' ')}: ${result.err}`).toBe(0);
        return result.out;
      };

      expect(ok('role', name, 'gm', '--operator', 'itest')).toContain('role player -> gm');
      expect(await repo.roleOf(id)).toBe('gm');
      ok('mute', name.toLowerCase(), '--minutes', '15', '--reason', 'Spam');
      const sanctions = JSON.parse(ok('sanctions', name, '--json')) as {
        status: { role: string; mute: { until: string } | null };
        sanctions: { kind: string; createdByLabel: string }[];
      };
      expect(sanctions.status.role).toBe('gm');
      expect(sanctions.status.mute?.until).toEqual(expect.any(String));
      expect(sanctions.sanctions).toEqual([
        expect.objectContaining({ kind: 'mute', createdByLabel: 'cli' }),
      ]);
      expect(ok('ban', `email:${email}`, '--days', '2')).toContain('every session revoked');
      expect((await accountRow(id)).bannedUntil?.getTime()).toBeGreaterThan(Date.now() + DAY_MS);
      // A ban leaves the role alone; the per-command GM check refuses through the ban.
      expect(await repo.roleOf(id)).toBe('gm');
      expect(await repo.staffStatusOf(id, new Date())).toEqual({
        role: 'gm',
        bannedUntil: (await accountRow(id)).bannedUntil,
      });
      expect(ok('unban', `account:${id}`)).toContain('1 ban(s) revoked');
      expect(await repo.staffStatusOf(id, new Date())).toEqual({ role: 'gm', bannedUntil: null });
      expect((await accountRow(id)).bannedUntil).toBeNull();
      expect(ok('unmute', name)).toContain('1 mute(s) revoked');

      const audit = JSON.parse(ok('audit', '--target', name, '--json')) as {
        entries: { command: string; source: string; actorLabel: string }[];
      };
      expect(audit.entries.map((e) => e.command)).toEqual([
        'unmute',
        'unban',
        'ban',
        'mute',
        'role',
      ]);
      expect(audit.entries.every((e) => e.source === 'cli')).toBe(true);
      expect(audit.entries.at(-1)?.actorLabel).toBe('cli:itest');
      expect(ok('audit', '--target', name)).toMatch(/^ID\s+CREATED/);

      // Reports: a day after the futureBase rows of this run, the newest report of all.
      const reporter = await newAccount();
      const report = await repo.insertReport(
        playerReportInput(reporter, id, {
          targetName: name,
          note: 'CLI test: \u001b[31mbarevná\u001b[0m poznámka.',
        }),
        new Date(futureBase() + DAY_MS),
      );
      const ref = report.id.slice(0, 8);
      const listed = ok('reports', 'list', '--limit', '1');
      expect(listed).toMatch(new RegExp(`^REF[^\\n]*\\n${ref}\\s`));
      expect(listed).not.toContain('\u001b');
      const shown = ok('reports', 'show', ref);
      expect(shown).toContain(`target account      ${id}`);
      expect(shown).toContain('[say] Zlobivec: Kupte zlato!');
      expect(shown).not.toContain('\u001b');
      expect(ok('reports', 'resolve', ref, 'dismissed', '--note', 'Bez důkazu')).toBe(
        `Player report ${ref}: new -> dismissed.\n`,
      );
      expect((await repo.findReportsByReference(report.id))[0]).toMatchObject({
        status: 'dismissed',
        resolvedBy: 'cli',
        resolutionNote: 'Bez důkazu',
      });
      const [resolveAudit] = await repo.listAudit({ limit: 1, targetAccountId: id });
      expect(resolveAudit).toMatchObject({
        command: 'reports_resolve',
        params: { report: report.id, from: 'new', to: 'dismissed', note: 'Bez důkazu' },
      });

      for (const output of outputs) expect(output).not.toContain(email);

      const usage = cli('mute', name);
      expect(usage.code).toBe(2);
      expect(usage.err).toContain('Usage: moderation');
      const missing = cli('sanctions', `email:${testEmail('nobody')}`);
      expect(missing).toMatchObject({
        code: 1,
        err: 'No account matches the given e-mail address.\n',
      });
      expect(
        await database.db
          .select({ id: schema.gmAudit.id })
          .from(schema.gmAudit)
          .where(and(eq(schema.gmAudit.targetAccountId, id), eq(schema.gmAudit.source, 'game'))),
      ).toEqual([]);
    });
  });
});
