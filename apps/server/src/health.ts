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
}

/** `GET /health`: 200 when the database answers `SELECT 1`, 503 otherwise. */
export function createHealthHandler({ version, pingDb }: HealthDeps) {
  return async (_req: Request, res: Response): Promise<void> => {
    const dbUp = await pingDb();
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
