/**
 * M5.1 events on PostgreSQL (docs/milestones/M5.1.md §4, §13.2, ADR 0033): migration 0010 (tables,
 * partial unique index, CHECKs, ledger reason `event_reward`), the Drizzle repository against the
 * shared contract cases (incl. concurrent starts) and the operator CLI end to end (the real entry
 * point through tsx). Needs a disposable PostgreSQL:
 * `DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`.
 *
 * Every run uses random zone ids, and every request this file inserts is completed, so a server
 * polling the same database never applies a test request.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { EventRepository } from '../src/events/types';
import { createDatabase, createEventRepository, type Database, schema } from '../src/persistence';
import { describeEventRepository, invasionInput, uniqueZone } from './event-repository-cases';

const url = process.env.DATABASE_URL;
const migrationsDir = fileURLToPath(new URL('../drizzle', import.meta.url));
const SERVER_DIR = fileURLToPath(new URL('..', import.meta.url));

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

describe.skipIf(!url)('events on PostgreSQL', () => {
  let database: Database;
  let repo: EventRepository;

  beforeAll(async () => {
    database = createDatabase(url ?? '');
    await database.migrate(migrationsDir);
    repo = createEventRepository(database.db);
  });
  afterAll(async () => {
    // Test rows: random test zones and requests of the CLI test (never a real zone).
    await database.db.execute(sql`delete from event_run where zone_id like 'zone.test\_%'`);
    await database.db.execute(sql`delete from event_chain where zone_id like 'zone.test\_%'`);
    await database.db.execute(
      sql`update event_request set handled_at = now(), result = 'expired'
          where handled_at is null and requested_by like 'cli:dbtest%'`,
    );
    await database.close();
  });

  describe('migration 0010', () => {
    it('created the indexes', async () => {
      const indexes = await database.db.execute<{ indexname: string; indexdef: string }>(
        sql`select indexname, indexdef from pg_indexes
            where tablename in ('event_run', 'event_request')`,
      );
      const byName = new Map(indexes.rows.map((row) => [row.indexname, row.indexdef]));
      expect(byName.get('event_run_one_open_idx')).toMatch(
        /UNIQUE INDEX .* \(zone_id, kind\) WHERE \(ended_at IS NULL\)/,
      );
      expect(byName.has('event_run_started_at_idx')).toBe(true);
      expect(byName.get('event_request_pending_idx')).toMatch(/WHERE \(handled_at IS NULL\)/);
    });

    it('refuses a second open run of a zone and kind at the database level (23505)', async () => {
      const zone = uniqueZone();
      await database.db
        .insert(schema.eventRun)
        .values({ eventId: 'event.gate_drill', kind: 'invasion', zoneId: zone, startedBy: 'raw' });
      const error = await rejection(
        database.db.insert(schema.eventRun).values({
          eventId: 'event.gate_drill',
          kind: 'invasion',
          zoneId: zone,
          startedBy: 'raw',
        }),
      );
      expect(sqlState(error)).toBe('23505');
    });

    it('refuses an unknown kind, outcome or request action (CHECK, 23514)', async () => {
      const zone = uniqueZone();
      for (const statement of [
        sql`insert into event_run (event_id, kind, zone_id, started_by)
            values ('event.x', 'party', ${zone}, 'raw')`,
        sql`insert into event_run (event_id, kind, zone_id, started_by, ended_at, outcome)
            values ('event.x', 'invasion', ${zone}, 'raw', now(), 'won')`,
        sql`insert into event_request (action, requested_by) values ('dance', 'cli:dbtest')`,
      ]) {
        expect(sqlState(await rejection(database.db.execute(statement)))).toBe('23514');
      }
    });

    it('allows the ledger reason event_reward', async () => {
      const check = await database.db.execute<{ def: string }>(
        sql`select pg_get_constraintdef(oid) as def from pg_constraint
            where conname = 'item_ledger_reason_ck'`,
      );
      expect(check.rows[0]?.def).toContain('event_reward');
    });
  });

  describe('migration 0020 (R2.3)', () => {
    it('widened the kinds and lets a server before it write its rows as it always did', async () => {
      const zone = uniqueZone();
      await database.db.execute(
        sql`insert into event_run (event_id, kind, zone_id, started_by)
            values ('event.x', 'invasion', ${zone}, 'old'), ('event.y', 'chain', ${zone}, 'new')`,
      );
      const rows = await database.db.execute<{ step: string | null }>(
        sql`select step from event_run where zone_id = ${zone}`,
      );
      expect(rows.rows).toEqual([{ step: null }, { step: null }]);
    });

    it('an open row of a chain looks like a boost that is over to a server before it', async () => {
      const zone = uniqueZone();
      const now = new Date();
      const input = { eventId: 'event.y', kind: 'chain' as const, zoneId: zone, step: 'smoke' };
      await repo.startRun({ ...input, startedBy: 'presence', endsAt: now }, now);
      // Its question at the start: open, no invasion, and still to come?
      const alive = await database.db.execute(
        sql`select 1 from event_run where zone_id = ${zone} and ended_at is null
            and kind <> 'invasion' and (ends_at is null or ends_at > now())`,
      );
      expect(alive.rows).toEqual([]);
    });

    it('event_chain has one row per zone and chain, and an aftermath always has its end', async () => {
      const zone = uniqueZone();
      const insert = (aftermath: string | null, until: Date | null) =>
        database.db.execute(
          sql`insert into event_chain (zone_id, chain_id, aftermath, aftermath_until, updated_at)
              values (${zone}, 'event.x', ${aftermath}, ${until}, now())`,
        );
      expect(sqlState(await rejection(insert('quiet', null)))).toBe('23514');
      expect(sqlState(await rejection(insert(null, new Date())))).toBe('23514');
      await insert('quiet', new Date());
      expect(sqlState(await rejection(insert(null, null)))).toBe('23505');
    });
  });

  describeEventRepository('Drizzle EventRepository (contract cases)', () =>
    Promise.resolve({ repo }),
  );

  describe('concurrent starts', () => {
    it('exactly one of eight wins', async () => {
      const zone = uniqueZone();
      const now = new Date();
      const results = await Promise.all(
        Array.from({ length: 8 }, (_, index) =>
          repo.startRun(invasionInput(zone, { startedBy: `cli:racer${index}` }), now),
        ),
      );
      const winners = results.filter((result) => result.ok);
      expect(winners).toHaveLength(1);
      for (const result of results) expect(result.run.id).toBe(winners[0]?.run.id);
    });
  });

  describe('operator CLI end to end', () => {
    const run = (...args: string[]) => {
      const result = spawnSync('node_modules/.bin/tsx', ['src/cli/events.ts', ...args], {
        cwd: SERVER_DIR,
        encoding: 'utf8',
        env: { ...process.env, DATABASE_URL: url, TZ: 'UTC' },
        timeout: 60_000,
      });
      return { code: result.status, out: result.stdout, err: result.stderr };
    };

    it('status and history exit 0', () => {
      const status = run('status', '--json');
      expect(status.err).toBe('');
      expect(status.code).toBe(0);
      expect(JSON.parse(status.out)).toHaveProperty('effectiveXpFactor');
      expect(run('history', '--limit', '3').code).toBe(0);
    });

    it('a request nobody answers times out with exit 1 and stays queued', async () => {
      // A server polling the same database may answer `no_event` within the second: also exit 1.
      const before = new Set((await repo.pendingRequests(1000)).map((row) => row.id));
      const result = run('stop', '--wait', '1', '--operator', 'dbtest');
      expect(result.code).toBe(1);
      expect(result.err).toMatch(/^(queued \d+, no answer within 1 s|refused: no_event)/);
      const mine = (await repo.pendingRequests(1000)).filter((row) => !before.has(row.id));
      for (const row of mine) {
        expect(row).toMatchObject({ action: 'stop', requestedBy: 'cli:dbtest' });
        await repo.completeRequest(row.id, 'expired', new Date());
      }
    });

    it('usage errors exit 2 without touching the database', () => {
      const result = run('xp', 'lots');
      expect(result.code).toBe(2);
      expect(result.err).toContain('factor');
    });

    it('an unreachable database is exit 1 without the connection string', () => {
      const result = spawnSync('node_modules/.bin/tsx', ['src/cli/events.ts', 'status'], {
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
