import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import * as schema from './schema';

export type Db = NodePgDatabase<typeof schema>;

export interface Database {
  readonly db: Db;
  /** `SELECT 1`; false when the database is unreachable (never throws). */
  ping(): Promise<boolean>;
  /** Applies pending drizzle-kit migrations from `migrationsFolder` (under an advisory lock). */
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

export function createDatabase(connectionString: string): Database {
  const pool = new pg.Pool({
    connectionString,
    max: 10,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    query_timeout: QUERY_TIMEOUT_MS,
  });
  // Idle client errors (e.g. postgres restart) must not crash the process; the next query reconnects.
  pool.on('error', () => {});
  // The pool listens only to idle clients. A connection lost inside a transaction must not crash the
  // process either: the running query rejects, the pool drops the client.
  pool.on('connect', (client) => client.on('error', () => {}));
  const db = drizzle({ client: pool, schema });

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
      const lock = await pool.connect();
      try {
        await lock.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);
        try {
          await migrate(db, { migrationsFolder });
        } finally {
          await lock.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]);
        }
      } finally {
        lock.release();
      }
    },
    close: () => pool.end(),
  };
}
