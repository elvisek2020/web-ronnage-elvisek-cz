/**
 * P1 bug reports on PostgreSQL (docs/milestones/P1.md §4.2, §4.5, §13.1): the Drizzle repository
 * (same contract cases as the memory one), foreign keys (character SET NULL, account CASCADE), the
 * service with the Drizzle character repository, and the operator CLI end to end (the real entry
 * point through tsx). Needs a disposable PostgreSQL:
 * `DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { BugReportRequestSchema } from '@ronnage/protocol';
import { eq, sql } from 'drizzle-orm';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AccountRepository } from '../src/auth/types';
import type { BugReportRepository } from '../src/bug-reports';
import { createBugReportService } from '../src/bug-reports/service';
import type { CharacterRepository } from '../src/characters/types';
import { createMetrics } from '../src/metrics';
import {
  createAccountRepository,
  createBugReportRepository,
  createCharacterRepository,
  createDatabase,
  type Database,
  schema,
} from '../src/persistence';
import { describeBugReportRepository, newestBase, reportInput } from './bug-report-cases';
import { testEmail } from './support-http';

const url = process.env.DATABASE_URL;
const migrationsDir = fileURLToPath(new URL('../drizzle', import.meta.url));
const SERVER_DIR = fileURLToPath(new URL('..', import.meta.url));

describe.skipIf(!url)('bug reports on PostgreSQL', () => {
  let database: Database;
  let accounts: AccountRepository;
  let characters: CharacterRepository;
  let repo: BugReportRepository;

  beforeAll(async () => {
    database = createDatabase(url ?? '');
    await database.migrate(migrationsDir);
    accounts = createAccountRepository(database.db);
    characters = createCharacterRepository(database.db);
    repo = createBugReportRepository(database.db);
    // "Newest first" cases insert rows ~100 years ahead (futureBase); drop those of earlier runs.
    // No real report is ever created in the future, so this never touches real data.
    await database.db
      .delete(schema.bugReport)
      .where(sql`${schema.bugReport.createdAt} > now() + interval '50 years'`);
  });
  afterAll(async () => {
    await database.close();
  });

  async function newAccount(): Promise<string> {
    const created = await accounts.create({ email: testEmail('dbreport'), passwordHash: 'x' });
    if (!created.ok) throw new Error('account not created');
    return created.account.id;
  }

  async function newNamedCharacter(accountId: string): Promise<{ id: string; name: string }> {
    const id = await newCharacter(accountId);
    const [row] = await database.db
      .select({ name: schema.character.name })
      .from(schema.character)
      .where(eq(schema.character.id, id));
    if (!row) throw new Error('character missing');
    return { id, name: row.name };
  }

  async function newCharacter(accountId: string): Promise<string> {
    const suffix = Math.random().toString(36).slice(2, 8);
    const created = await characters.create(
      {
        accountId,
        name: `Hlas${suffix}`,
        nameKey: `hlas${suffix}`,
        classId: 'class.warden',
        zoneId: 'zone.test',
        x: 1,
        z: 2,
        hp: 10,
        mp: 5,
      },
      10,
    );
    if (!created.ok) throw new Error(`character not created: ${created.reason}`);
    return created.character.id;
  }

  describeBugReportRepository('Drizzle BugReportRepository', async () => {
    const accountId = await newAccount();
    return {
      repo,
      accountId,
      async insertWithId(id: string, createdAt: Date) {
        await database.db.insert(schema.bugReport).values({
          id,
          accountId,
          description: 'Explicitní id kvůli dvojznačné referenci.',
          clientVersion: 'test',
          serverVersion: 'test',
          createdAt,
        });
      },
      newCharacter: () => newNamedCharacter(accountId),
      async deleteCharacter(id: string) {
        await database.db
          .update(schema.character)
          .set({ deletedAt: new Date() })
          .where(eq(schema.character.id, id));
      },
    };
  });

  it('round-trips jsonb client errors and double coordinates exactly', async () => {
    const accountId = await newAccount();
    const input = reportInput(accountId, {
      posX: 1023.987654321,
      posZ: -0.000001,
      clientErrors: [
        { atMs: 1_766_300_000_123, kind: 'unhandled_rejection', message: 'Žluťoučký "kůň" \\ ' },
        { atMs: 2, kind: 'console', message: '', source: 'chunk-ab.js:10:20' },
      ],
    });
    const record = await repo.insert(input, new Date());
    const [stored] = await repo.findByReference(record.id);
    expect(stored).toMatchObject(input);
  });

  it('the status CHECK refuses unknown values', async () => {
    const record = await repo.insert(reportInput(await newAccount()), new Date());
    await expect(repo.setStatus(record.id, 'closed' as never, 1, new Date())).rejects.toThrow();
  });

  it('deleting a character keeps the report (SET NULL); deleting the account removes it', async () => {
    const accountId = await newAccount();
    const characterId = await newCharacter(accountId);
    const record = await repo.insert(reportInput(accountId, { characterId }), new Date());
    await database.db.delete(schema.character).where(eq(schema.character.id, characterId));
    expect((await repo.findByReference(record.id))[0]?.characterId).toBeNull();
    await database.db.delete(schema.account).where(eq(schema.account.id, accountId));
    expect(await repo.findByReference(record.id)).toEqual([]);
  });

  it('service: own character kept, foreign one dropped, texts redacted', async () => {
    const owner = await newAccount();
    const stranger = await newAccount();
    const characterId = await newCharacter(owner);
    const service = createBugReportService({
      reports: repo,
      characters,
      serverVersion: 'db-test',
      now: Date.now,
      logger: pino({ level: 'silent' }),
      metrics: createMetrics(),
    });
    const request = BugReportRequestSchema.parse({
      description: 'Nejde se přihlásit jako hrac@example.test, prosím o pomoc.',
      category: 'connection',
      context: {
        clientVersion: '20261221.1200',
        characterId,
        zoneId: 'zone.test',
        position: { x: 1, z: 2 },
        errors: [{ atMs: 1, kind: 'error', message: `token=${'x'.repeat(40)}` }],
      },
    });
    const own = await service.submit({ accountId: owner, request, userAgent: 'DbTest/1' });
    const foreign = await service.submit({ accountId: stranger, request, userAgent: undefined });
    const [ownStored] = await repo.findByReference(own.id);
    const [foreignStored] = await repo.findByReference(foreign.id);
    expect(ownStored).toMatchObject({
      characterId,
      description: 'Nejde se přihlásit jako [email], prosím o pomoc.',
      serverVersion: 'db-test',
      userAgent: 'DbTest/1',
      clientErrors: [{ atMs: 1, kind: 'error', message: 'token=[token]' }],
    });
    expect(foreignStored?.characterId).toBeNull();
    expect(foreignStored?.userAgent).toBeNull();
  });

  it('stores reports whose texts contained NUL and lone surrogates (sanitised, no 500)', async () => {
    const owner = await newAccount();
    const service = createBugReportService({
      reports: repo,
      characters,
      serverVersion: 'db-test',
      now: Date.now,
      logger: pino({ level: 'silent' }),
      metrics: createMetrics(),
    });
    const request = BugReportRequestSchema.parse({
      description: 'Null byte \u0000 in description here',
      context: {
        clientVersion: '2026\u0000',
        characterId: null,
        zoneId: 'zone.\u0000test',
        position: null,
        errors: [
          { atMs: 1, kind: 'error', message: 'nul \u0000 x', source: 'a.js\u0000:1' },
          { atMs: 2, kind: 'console', message: 'lone \uD800 surrogate \u001b[0m' },
        ],
      },
    });
    const record = await service.submit({
      accountId: owner,
      request,
      userAgent: 'Agent\u0000/1 \uDC00',
    });
    const [stored] = await repo.findByReference(record.id);
    expect(stored).toMatchObject({
      description: 'Null byte  in description here',
      clientVersion: '2026',
      zoneId: 'zone.test',
      userAgent: 'Agent/1 \uFFFD',
      clientErrors: [
        { atMs: 1, kind: 'error', message: 'nul  x', source: 'a.js:1' },
        { atMs: 2, kind: 'console', message: 'lone \uFFFD surrogate [0m' },
      ],
    });
  });

  describe('reports CLI end to end (tsx entry point)', () => {
    const cli = (...args: string[]) => {
      const result = spawnSync('node_modules/.bin/tsx', ['src/cli/reports.ts', ...args], {
        cwd: SERVER_DIR,
        encoding: 'utf8',
        env: { ...process.env, DATABASE_URL: url, BUG_REPORT_RETENTION_DAYS: '' },
        timeout: 60_000,
      });
      return { code: result.status, out: result.stdout, err: result.stderr };
    };

    it('list, show, mark, stats and purge against the database', async () => {
      const accountId = await newAccount();
      // A day after every stored row (contract cases of this and earlier runs): the newest report.
      const base = (await newestBase(repo)) + 24 * 3600 * 1000;
      const record = await repo.insert(
        reportInput(accountId, { description: 'CLI test: \u001b[31mbarevný\u001b[0m popis.' }),
        new Date(base),
      );
      const ref = record.id.slice(0, 8);

      const listed = cli('list', '--status', 'all', '--limit', '1', '--json');
      expect(listed.code, listed.err).toBe(0);
      const parsed = JSON.parse(listed.out) as { reports: { id: string; description: string }[] };
      expect(parsed.reports.map((r) => r.id)).toEqual([record.id]);
      expect(parsed.reports[0]?.description).toBe(record.description);

      const table = cli('list', '--status', 'new', '--limit', '1');
      expect(table.code, table.err).toBe(0);
      expect(table.out).toMatch(new RegExp(`^REF[^\\n]*\\n${ref}\\s`));
      expect(table.out).not.toContain('\u001b');

      const shown = cli('show', ref);
      expect(shown.code, shown.err).toBe(0);
      expect(shown.out).toContain(`id              ${record.id}`);
      expect(shown.out).toContain(`account         ${accountId}`);
      expect(shown.out).not.toContain('\u001b');

      const marked = cli('mark', ref, 'resolved');
      expect(marked.code, marked.err).toBe(0);
      expect(marked.out).toBe(`Bug report ${ref}: new -> resolved.\n`);
      expect((await repo.findByReference(record.id))[0]).toMatchObject({
        status: 'resolved',
        version: 2,
      });

      const stats = cli('stats', '--json');
      expect(stats.code, stats.err).toBe(0);
      const counts = JSON.parse(stats.out) as {
        counts: Record<string, number>;
        total: number;
        newest: string;
      };
      expect(counts.counts.resolved).toBeGreaterThanOrEqual(1);
      expect(counts.total).toBe(counts.counts.new! + counts.counts.seen! + counts.counts.resolved!);
      expect(counts.newest).toBe(new Date(base).toISOString());

      const missing = cli('show', 'ffffffff-ffff');
      expect(missing.code).toBe(1);

      // purge with a huge retention deletes nothing of this run's future rows
      const purged = cli('purge', '--days', '3650');
      expect(purged.code, purged.err).toBe(0);
      expect(purged.out).toMatch(/^Deleted \d+ bug report\(s\) older than 3650 days/);
      expect((await repo.findByReference(record.id))[0]?.id).toBe(record.id);
    }, 120_000);
  });
});
