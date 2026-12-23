/**
 * The connection pool on PostgreSQL (persistence/db.ts): a connection that the server loses while a
 * transaction holds it (restart of PostgreSQL, `pg_terminate_backend`) fails that transaction and
 * nothing else. Without a listener on the checked-out client the `error` event would end the process.
 * Needs a disposable PostgreSQL: `DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`.
 */
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from '../src/persistence';

const url = process.env.DATABASE_URL;

describe.skipIf(!url)('a connection lost inside a transaction', () => {
  const database: Database = createDatabase(url ?? 'postgres://unused');
  const { db } = database;
  afterAll(() => database.close());

  const pidOf = async (executor: Pick<Database['db'], 'execute'>): Promise<number> => {
    const { rows } = await executor.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`);
    return rows[0]!.pid;
  };
  const terminate = (pid: number) => db.execute(sql`SELECT pg_terminate_backend(${pid})`);

  it('during a query: the transaction rejects, the pool works on', async () => {
    const transaction = db.transaction(async (tx) => {
      const pid = await pidOf(tx);
      const query = tx.execute(sql`SELECT pg_sleep(30)`);
      await terminate(pid);
      await query;
    });
    await expect(transaction).rejects.toThrow();
    expect(await database.ping()).toBe(true);
  });

  it('between two queries: the next one rejects, the pool works on', async () => {
    const transaction = db.transaction(async (tx) => {
      await terminate(await pidOf(tx));
      await new Promise((resolve) => setTimeout(resolve, 100));
      await tx.execute(sql`SELECT 1`);
    });
    await expect(transaction).rejects.toThrow();
    expect(await database.ping()).toBe(true);
  });
});
