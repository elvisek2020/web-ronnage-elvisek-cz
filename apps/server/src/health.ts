import type { Request, Response } from 'express';

export interface HealthBody {
  status: 'ok' | 'degraded';
  version: string;
  db: 'ok' | 'down';
}

export interface HealthDeps {
  version: string;
  /** Resolves false (never rejects) when the database is unreachable. */
  pingDb: () => Promise<boolean>;
  /** Milliseconds that never jump (default `performance.now`). */
  now?: () => number;
}

/** Anybody may ask, and the pool is the one the game saves with: one ping a second is enough for everybody. */
const PING_VALID_MS = 1000;

/** Shares a ping that runs and its answer until `PING_VALID_MS` after it was asked. */
function sharedPing(pingDb: () => Promise<boolean>, now: () => number): () => Promise<boolean> {
  let last: { askedAtMs: number; answer: Promise<boolean>; isRunning: boolean } | null = null;
  return () => {
    if (last && (last.isRunning || now() - last.askedAtMs < PING_VALID_MS)) return last.answer;
    const ping = {
      askedAtMs: now(),
      isRunning: true,
      answer: pingDb().finally(() => {
        ping.isRunning = false;
      }),
    };
    last = ping;
    return ping.answer;
  };
}

/** `GET /health`: 200 when the database answers `SELECT 1`, 503 otherwise; the answer is at most a second old. */
export function createHealthHandler({ version, pingDb, now }: HealthDeps) {
  const ping = sharedPing(pingDb, now ?? (() => performance.now()));
  return async (_req: Request, res: Response): Promise<void> => {
    const dbUp = await ping();
    const body: HealthBody = {
      status: dbUp ? 'ok' : 'degraded',
      version,
      db: dbUp ? 'ok' : 'down',
    };
    res
      .status(dbUp ? 200 : 503)
      .set('Cache-Control', 'no-store')
      .json(body);
  };
}
