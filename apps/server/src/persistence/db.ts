import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import * as schema from './schema';

export type Db = NodePgDatabase<typeof schema>;

export interface Database {
  readonly db: Db;
  /** `SELECT 1`; false when the database is unreachable (never throws). */
  ping(): Promise<boolean>;
  /**
   * Applies pending drizzle-kit migrations from `migrationsFolder`, under an advisory lock and on a
   * connection of its own WITHOUT a time limit per statement: with the limit of the pool one slow
   * statement (a check over a grown table, a wait for another migrator) would end every start of the server.
   */
  migrate(migrationsFolder: string): Promise<void>;
  close(): Promise<void>;
}

const CONNECT_TIMEOUT_MS = 2_000;
const QUERY_TIMEOUT_MS = 5_000;
/**
 * Session-level advisory lock key held while migrating, so concurrent migrators (parallel test
 * files, a second server instance) apply migrations one after another instead of racing.
 */
const MIGRATION_LOCK_KEY = 72_150_001;

/**
 * `db.transaction` that gives a connection back to the pool only when its transaction is really over, instead of the
 * one of drizzle. `query_timeout` of `pg` ends the WAITING for an answer, not the statement: when the `rollback` behind
 * a statement that hangs gets no answer either, drizzle returns a connection with an OPEN transaction, and the next
 * `commit` on it also commits the half that was reported as failed (things moved, no money, no new revision). And a
 * `begin` without an answer never returned its connection at all: ten of them and the pool was used up for good.
 * Such a connection is closed here, PostgreSQL then rolls back.
 */
function transactionsOf(pool: pg.Pool): Db['transaction'] {
  /** One drizzle over each connection, made once. */
  const sessions = new WeakMap<pg.PoolClient, Db>();
  return async (work, config) => {
    const client = await pool.connect();
    let session = sessions.get(client);
    if (!session) {
      // With a single connection drizzle neither takes nor returns one.
      session = drizzle({ client, schema });
      sessions.set(client, session);
    }
    let begun = false;
    try {
      return await session.transaction((tx) => {
        begun = true;
        return work(tx);
      }, config);
    } finally {
      // The status comes with the last answer: `I` after a `begin` that was answered = committed or rolled back.
      const over = begun && client.getTransactionStatus() === 'I';
      client.release(over ? undefined : new Error('the transaction did not end'));
    }
  };
}

export interface DatabaseOptions {
  /** How long the pool waits for the answer to one statement (default 5 s); shorter only in tests. */
  readonly queryTimeoutMs?: number;
}

export function createDatabase(connectionString: string, options: DatabaseOptions = {}): Database {
  const pool = new pg.Pool({
    connectionString,
    max: 10,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    query_timeout: options.queryTimeoutMs ?? QUERY_TIMEOUT_MS,
  });
  // Idle client errors (e.g. postgres restart) must not crash the process; the next query reconnects.
  pool.on('error', () => {});
  // The pool listens only to idle clients. A connection lost inside a transaction must not crash the
  // process either: the running query rejects, the pool drops the client.
  pool.on('connect', (client) => client.on('error', () => {}));
  const db = drizzle({ client: pool, schema });
  db.transaction = transactionsOf(pool);

  return {
    db,
    async ping() {
      try {
        await pool.query('SELECT 1');
        return true;
      } catch {
        return false;
      }
    },
    async migrate(migrationsFolder) {
      const client = new pg.Client({
        connectionString,
        connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
      });
      // As in the pool: a lost connection rejects the running query, it never ends the process.
      client.on('error', () => {});
      try {
        await client.connect();
        // Held by the session, so closing the connection gives it back whatever happens in between.
        await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);
        await migrate(drizzle({ client }), { migrationsFolder });
      } finally {
        await client.end().catch(() => {});
      }
    },
    close: () => pool.end(),
  };
}
