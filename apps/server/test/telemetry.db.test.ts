/**
 * P1.2 heat map on PostgreSQL (docs/milestones/P1.2.md §4.1, §4.3, §5.4, §13.1, ADR 0026):
 * migration 0008 (`telemetry_heat` primary key, samples CHECK, bucket index), the Drizzle
 * repository against the shared contract cases, housekeeping retention with the real repository
 * and the operator CLI end to end (tsx). Needs a disposable PostgreSQL:
 * `DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`.
 *
 * Every row this file writes has a `zone.case_…` / `zone.dbtest_…` zone id and is deleted in
 * afterAll.
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHousekeeping } from '../src/housekeeping';
import { createMetrics } from '../src/metrics';
import {
  createDatabase,
  createTelemetryHeatRepository,
  type Database,
  schema,
} from '../src/persistence';
import type { TelemetryHeatRepository } from '../src/telemetry/types';
import { bucket, describeTelemetryHeatRepository, sample } from './telemetry-repository-cases';

const url = process.env.DATABASE_URL;
const migrationsDir = fileURLToPath(new URL('../drizzle', import.meta.url));
const SERVER_DIR = fileURLToPath(new URL('..', import.meta.url));
const DAY_MS = 24 * 3600 * 1000;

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

const dbZone = () => `zone.dbtest_${randomBytes(6).toString('hex')}`;

describe.skipIf(!url)('telemetry heat map on PostgreSQL', () => {
  let database: Database;
  let repo: TelemetryHeatRepository;

  beforeAll(async () => {
    database = createDatabase(url ?? '');
    await database.migrate(migrationsDir);
    repo = createTelemetryHeatRepository(database.db);
  });
  afterAll(async () => {
    await database.db.execute(
      sql`delete from telemetry_heat where zone_id like 'zone.case\\_%' or zone_id like 'zone.dbtest\\_%'`,
    );
    await database.close();
  });

  describe('migration 0008', () => {
    it('created the primary key, the bucket index and the samples CHECK', async () => {
      const indexes = await database.db.execute<{ indexname: string }>(
        sql`select indexname from pg_indexes where tablename = 'telemetry_heat'`,
      );
      const names = indexes.rows.map((row) => row.indexname);
      expect(names).toContain('telemetry_heat_zone_id_bucket_start_cell_x_cell_z_pk');
      expect(names).toContain('telemetry_heat_bucket_start_idx');
      const zone = dbZone();
      const zero = await rejection(
        database.db
          .insert(schema.telemetryHeat)
          .values({ zoneId: zone, bucketStart: bucket(1966), cellX: 0, cellZ: 0, samples: 0 }),
      );
      expect(sqlState(zero)).toBe('23514');
      await database.db
        .insert(schema.telemetryHeat)
        .values({ zoneId: zone, bucketStart: bucket(1966), cellX: 0, cellZ: 0, samples: 1 });
      const duplicate = await rejection(
        database.db
          .insert(schema.telemetryHeat)
          .values({ zoneId: zone, bucketStart: bucket(1966), cellX: 0, cellZ: 0, samples: 1 }),
      );
      expect(sqlState(duplicate)).toBe('23505');
    });
  });

  describeTelemetryHeatRepository('Drizzle TelemetryHeatRepository (contract cases)', () =>
    Promise.resolve({ repo, isolated: false }),
  );

  it('a batch failing in SQL rolls the whole call back (one transaction)', async () => {
    const zone = dbZone();
    const rows = Array.from({ length: 1500 }, (_, index) =>
      sample(zone, bucket(1967), index % 50, Math.floor(index / 50), 1),
    );
    await repo.addSamples(rows);
    // Same 1500 keys again plus a row in the second batch that PostgreSQL refuses (NUL in text,
    // SQLSTATE 22021): the first batch of 1000 must not stay committed.
    const poisoned = [...rows, sample(`${zone}\u0000`, bucket(1967), 0, 0, 1)];
    const error = await rejection(repo.addSamples(poisoned));
    expect(sqlState(error)).toBe('22021');
    const after = await repo.totals({ zoneId: zone, since: bucket(1967), until: bucket(1968) });
    expect(after).toHaveLength(1500);
    expect(after.reduce((sum, cell) => sum + cell.samples, 0)).toBe(1500);
  });

  it('housekeeping deletes heat rows older than the retention with the real repository', async () => {
    const zone = dbZone();
    const nowMs = Date.UTC(1969, 6, 1);
    await repo.addSamples([
      sample(zone, new Date(nowMs - 91 * DAY_MS), 1, 1),
      sample(zone, new Date(nowMs - 89 * DAY_MS), 2, 2),
    ]);
    const metrics = createMetrics();
    const housekeeping = startHousekeeping({
      bugReports: { deleteOlderThan: () => Promise.resolve(0) },
      passwordResets: { deleteStale: () => Promise.resolve(0) },
      retentionDays: 90,
      playerReports: { deleteResolvedReportsBefore: () => Promise.resolve(0) },
      playerReportRetentionDays: 180,
      telemetryHeat: repo,
      telemetryRetentionDays: 90,
      intervalMs: 3_600_000,
      now: () => nowMs,
      logger: pino({ level: 'silent' }),
      metrics,
    });
    try {
      const result = await housekeeping.runOnce();
      expect(result.telemetryHeatDeleted).toBeGreaterThanOrEqual(1);
      const left = await repo.totals({ zoneId: zone, since: bucket(1960), until: bucket(1970) });
      expect(left.map((cell) => cell.cellX)).toEqual([2]);
    } finally {
      housekeeping.stop();
    }
  });

  describe('operator CLI end to end', () => {
    const run = (...args: string[]) => {
      const result = spawnSync('node_modules/.bin/tsx', ['src/cli/telemetry.ts', ...args], {
        cwd: SERVER_DIR,
        encoding: 'utf8',
        env: { ...process.env, DATABASE_URL: url, TELEMETRY_RETENTION_DAYS: '' },
        timeout: 60_000,
      });
      return { code: result.status, out: result.stdout, err: result.stderr };
    };

    it('heat (csv, grid) and stats read the table', async () => {
      const zone = dbZone();
      await repo.addSamples([
        sample(zone, bucket(1968, 3), 4, 6, 5),
        sample(zone, bucket(1968, 4), 4, 6, 2),
        sample(zone, bucket(1968, 4), 5, 6, 1),
      ]);
      const range = ['--zone', zone, '--since', '1968-01-01', '--until', '1968-01-02'];
      const csv = run('heat', ...range, '--format', 'csv');
      expect(csv.err).toBe('');
      expect(csv.code).toBe(0);
      expect(csv.out).toBe(
        `zone_id,cell_x,cell_z,x_m,z_m,samples\n${zone},4,6,36,52,7\n${zone},5,6,44,52,1\n`,
      );
      const grid = run('heat', ...range);
      expect(grid.code).toBe(0);
      expect(grid.out).toContain(`zone ${zone}: 2 cells, 8 samples, busiest cell 7`);
      expect(grid.out).toContain('48 |@:|');
      const stats = run('stats', '--json');
      expect(stats.code).toBe(0);
      const parsed = JSON.parse(stats.out) as { rows: number; oldest: string | null };
      expect(parsed.rows).toBeGreaterThanOrEqual(2);
    });

    it('rejects an invalid TELEMETRY_RETENTION_DAYS with exit 2', () => {
      const result = spawnSync('node_modules/.bin/tsx', ['src/cli/telemetry.ts', 'stats'], {
        cwd: SERVER_DIR,
        encoding: 'utf8',
        env: { ...process.env, DATABASE_URL: url, TELEMETRY_RETENTION_DAYS: '3' },
        timeout: 60_000,
      });
      expect(result.status).toBe(2);
      expect(result.stderr).toContain('TELEMETRY_RETENTION_DAYS must be an integer 7-3650');
    });
  });
});
