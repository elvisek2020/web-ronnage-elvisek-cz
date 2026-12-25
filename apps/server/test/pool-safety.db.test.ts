/**
 * What the pool does with a connection whose statement got no answer in time (persistence/db.ts). `pg` only stops
 * WAITING then: the statement runs on, the transaction stays open. Such a connection must never serve anybody else,
 * otherwise the next `commit` on it would also commit the half of a transaction that was reported as failed.
 * Needs a disposable PostgreSQL: `DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from '../src/persistence';
import { createOwnDatabase, type OwnDatabase } from './support-db';
import { createSlowLine } from './support-slow-line';

const url = process.env.DATABASE_URL;
const TIMEOUT_MS = 250;

describe.skipIf(!url)('a statement without an answer in time', () => {
  let own: OwnDatabase;
  beforeAll(async () => {
    own = await createOwnDatabase(url ?? '', 'ronnage_pool');
    await own.query('CREATE TABLE note (text text NOT NULL)');
  });
  afterAll(() => own.drop());

  const notes = async () =>
    (await own.query<{ text: string }>('SELECT text FROM note ORDER BY text')).map((r) => r.text);
  const write = (database: Database, text: string) =>
    database.db.transaction((tx) => tx.execute(sql`INSERT INTO note VALUES (${text})`));

  it('the rollback gets none either: the half that was written is never committed by the next one', async () => {
    const database = createDatabase(own.url, { queryTimeoutMs: TIMEOUT_MS });
    try {
      await expect(
        database.db.transaction(async (tx) => {
          await tx.execute(sql`INSERT INTO note VALUES ('half')`);
          await tx.execute(sql`SELECT pg_sleep(${(TIMEOUT_MS * 4) / 1000})`);
        }),
      ).rejects.toThrow();
      // The sleep is over: a connection given back to the pool would be free again, inside the old transaction.
      await new Promise((resolve) => setTimeout(resolve, TIMEOUT_MS * 4));
      await write(database, 'whole');
      expect(await notes()).toEqual(['whole']);
      const open = await own.query(
        `SELECT state FROM pg_stat_activity WHERE datname = current_database() AND state LIKE 'idle in transaction%'`,
      );
      expect(open).toEqual([]);
    } finally {
      await database.close();
    }
  });

  it('a database that stands still for a while does not use up the pool', async () => {
    const line = await createSlowLine(own.url);
    const database = createDatabase(line.url, { queryTimeoutMs: TIMEOUT_MS });
    try {
      // Ten connections = the whole pool; all of them open and idle.
      await Promise.all(
        Array.from({ length: 10 }, () => database.db.execute(sql`SELECT pg_sleep(0.1)`)),
      );
      line.freeze();
      const stuck = await Promise.allSettled(
        Array.from({ length: 10 }, (_, i) => write(database, `stuck ${i}`)),
      );
      expect(stuck.every((result) => result.status === 'rejected')).toBe(true);
      line.thaw();
      await write(database, 'after');
      expect((await notes()).filter((text) => text !== 'whole')).toEqual(['after']);
    } finally {
      await database.close();
      await line.close();
    }
  });

  it('an ordinary refusal keeps the connection', async () => {
    const database = createDatabase(own.url, { queryTimeoutMs: TIMEOUT_MS });
    try {
      const pid = async () =>
        (await database.db.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`)).rows[0]
          ?.pid;
      const before = await pid();
      await expect(
        database.db.transaction(() => Promise.reject(new Error('changed my mind'))),
      ).rejects.toThrow('changed my mind');
      await expect(
        database.db.transaction((tx) => tx.execute(sql`SELECT * FROM nowhere`)),
      ).rejects.toThrow();
      const isolation = await database.db.transaction(
        async (tx) => (await tx.execute(sql`SHOW transaction_isolation`)).rows,
        { isolationLevel: 'repeatable read' },
      );
      expect(isolation).toEqual([{ transaction_isolation: 'repeatable read' }]);
      expect(await pid()).toBe(before);
    } finally {
      await database.close();
    }
  });
});
