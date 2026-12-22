/**
 * P1.2 maintenance windows on PostgreSQL (docs/milestones/P1.2.md §4, §13.1, ADR 0026): migration
 * 0008 (table, partial unique index, reason CHECK), the Drizzle repository against the shared
 * contract cases (incl. two concurrent announces) and the operator CLI end to end (the real entry
 * point through tsx). Needs a disposable PostgreSQL:
 * `DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`.
 *
 * The table allows one open window per database: this file leaves none behind (afterAll cancels),
 * so a server using the same database is never closed by a test.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MaintenanceRepository } from '../src/maintenance/types';
import {
  createDatabase,
  createMaintenanceRepository,
  type Database,
  schema,
} from '../src/persistence';
import { describeMaintenanceRepository } from './maintenance-repository-cases';

const url = process.env.DATABASE_URL;
const migrationsDir = fileURLToPath(new URL('../drizzle', import.meta.url));
const SERVER_DIR = fileURLToPath(new URL('..', import.meta.url));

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

describe.skipIf(!url)('maintenance windows on PostgreSQL', () => {
  let database: Database;
  let repo: MaintenanceRepository;

  /** Closes the open window, if any (test helper, not part of the repository). */
  async function closeOpen(): Promise<void> {
    await database.db.execute(
      sql`update maintenance_window set cancelled_at = now(), cancelled_by = 'test:reset'
          where cancelled_at is null and completed_at is null`,
    );
  }

  beforeAll(async () => {
    database = createDatabase(url ?? '');
    await database.migrate(migrationsDir);
    repo = createMaintenanceRepository(database.db);
    // The contract cases announce ~100 years ahead; drop such rows of earlier runs (no real window
    // is ever announced that far in the future).
    await closeOpen();
    await database.db.execute(
      sql`delete from maintenance_window where announced_at > now() + interval '50 years'`,
    );
  });
  afterAll(async () => {
    await closeOpen();
    await database.db.execute(
      sql`delete from maintenance_window where announced_at > now() + interval '50 years'`,
    );
    await database.close();
  });

  describe('migration 0008', () => {
    it('created the table, the partial unique index and the announced_at index', async () => {
      const indexes = await database.db.execute<{ indexname: string; indexdef: string }>(
        sql`select indexname, indexdef from pg_indexes where tablename = 'maintenance_window'`,
      );
      const byName = new Map(indexes.rows.map((row) => [row.indexname, row.indexdef]));
      expect(byName.get('maintenance_window_one_open_idx')).toMatch(
        /UNIQUE INDEX .* WHERE \(\(cancelled_at IS NULL\) AND \(completed_at IS NULL\)\)/,
      );
      expect(byName.has('maintenance_window_announced_at_idx')).toBe(true);
    });

    it('refuses a second open row at the database level (23505)', async () => {
      await closeOpen();
      await database.db
        .insert(schema.maintenanceWindow)
        .values({ shutdownAt: new Date(Date.now() + 3_600_000), announcedBy: 'test:raw' });
      const error = await rejection(
        database.db
          .insert(schema.maintenanceWindow)
          .values({ shutdownAt: new Date(Date.now() + 7_200_000), announcedBy: 'test:raw' }),
      );
      expect(sqlState(error)).toBe('23505');
      await closeOpen();
    });

    it('refuses an unknown reason (CHECK, 23514) and defaults announced_at to now()', async () => {
      await closeOpen();
      const error = await rejection(
        database.db.execute(
          sql`insert into maintenance_window (shutdown_at, reason, announced_by)
              values (now() + interval '1 hour', 'party', 'test:raw')`,
        ),
      );
      expect(sqlState(error)).toBe('23514');
      const [row] = await database.db
        .insert(schema.maintenanceWindow)
        .values({ shutdownAt: new Date(Date.now() + 3_600_000), announcedBy: 'test:raw' })
        .returning();
      expect(Math.abs((row?.announcedAt.getTime() ?? 0) - Date.now())).toBeLessThan(60_000);
      expect(row?.reason).toBeNull();
      await closeOpen();
    });
  });

  describeMaintenanceRepository('Drizzle MaintenanceRepository (contract cases)', () =>
    Promise.resolve({ repo, reset: closeOpen }),
  );

  describe('many concurrent announces', () => {
    it('exactly one of eight wins', async () => {
      await closeOpen();
      const base = Date.now() + 100 * 365 * 24 * 3_600_000 + 400 * 24 * 3_600_000;
      const results = await Promise.all(
        Array.from({ length: 8 }, (_, index) =>
          repo.announce(
            {
              shutdownAt: new Date(base + (index + 1) * 60_000),
              reason: null,
              announcedBy: `cli:racer${index}`,
            },
            new Date(base),
          ),
        ),
      );
      const winners = results.filter((result) => result.ok);
      expect(winners).toHaveLength(1);
      for (const result of results) expect(result.window.id).toBe(winners[0]?.window.id);
      await closeOpen();
    });
  });

  describe('operator CLI end to end', () => {
    const run = (...args: string[]) => {
      const result = spawnSync('node_modules/.bin/tsx', ['src/cli/maintenance.ts', ...args], {
        cwd: SERVER_DIR,
        encoding: 'utf8',
        env: { ...process.env, DATABASE_URL: url, TZ: 'UTC' },
        timeout: 60_000,
      });
      return { code: result.status, out: result.stdout, err: result.stderr };
    };

    it('announce, status, a refused second announce, cancel and history', async () => {
      await closeOpen();
      const announced = run(
        'announce',
        '--in',
        '1h',
        '--reason',
        'hardware',
        '--operator',
        'dbtest',
        '--json',
      );
      expect(announced.err).toBe('');
      expect(announced.code).toBe(0);
      const record = JSON.parse(announced.out) as {
        id: string;
        status: string;
        announcedBy: string;
      };
      expect(record).toMatchObject({
        status: 'open',
        announcedBy: 'cli:dbtest',
        reason: 'hardware',
      });
      expect((await repo.open())?.id).toBe(record.id);

      const status = run('status');
      expect(status.code).toBe(0);
      expect(status.out).toMatch(
        new RegExp(
          `^open ${record.id.slice(0, 8)}: shutdown at \\S+Z \\(\\S+ \\S+ UTC\\), in (?:1h|59m(?: \\d+s)?), reason hardware`,
        ),
      );

      const second = run('announce', '--in', '10m');
      expect(second.code).toBe(1);
      expect(second.err).toContain(`already open (${record.id.slice(0, 8)}`);

      const cancelled = run('cancel', '--operator', 'dbtest');
      expect(cancelled.code).toBe(0);
      expect(cancelled.out).toMatch(
        new RegExp(`^cancelled ${record.id.slice(0, 8)} \\(shutdown was at`),
      );
      expect(await repo.open()).toBeNull();
      expect(run('cancel').code).toBe(1);
      expect(run('status', '--json').out).toBe('null\n');

      const history = run('history', '--limit', '100', '--json');
      expect(history.code).toBe(0);
      const rows = JSON.parse(history.out) as { id: string; status: string; cancelledBy: string }[];
      expect(rows.find((row) => row.id === record.id)).toMatchObject({
        status: 'cancelled',
        cancelledBy: 'cli:dbtest',
      });
      // Five tsx subprocesses: well past the 5 s default when the suite runs in parallel.
    }, 60_000);

    it('usage errors exit 2 without touching the database', () => {
      const result = run('announce', '--in', '5s');
      expect(result.code).toBe(2);
      expect(result.err).toContain('--in must be between 10s and 24h');
    });

    it('an unreachable database is exit 1 without the connection string', () => {
      const result = spawnSync('node_modules/.bin/tsx', ['src/cli/maintenance.ts', 'status'], {
        cwd: SERVER_DIR,
        encoding: 'utf8',
        env: {
          ...process.env,
          DATABASE_URL: 'postgres://ronnage:not-the-password@127.0.0.1:1/ronnage',
        },
        timeout: 60_000,
      });
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/^error: /);
      expect(result.stderr).not.toContain('not-the-password');
    });
  });
});
