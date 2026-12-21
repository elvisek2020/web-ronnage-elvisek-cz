import { pino, type Logger } from 'pino';
import type { Config } from './config';
import { APP_VERSION } from './version';

export type { Logger };

/** JSON logs to stdout; pretty-printed only for interactive local development. */
export function createLogger(config: Pick<Config, 'LOG_LEVEL' | 'NODE_ENV'>): Logger {
  const pretty = config.NODE_ENV === 'development' && process.stdout.isTTY;
  return pino({
    level: config.LOG_LEVEL,
    base: { service: 'ronnage-server', version: APP_VERSION },
    ...(pretty ? { transport: { target: 'pino-pretty' } } : {}),
  });
}

interface QueryErrorLike {
  name?: unknown;
  message?: unknown;
  code?: unknown;
  query?: unknown;
  params?: unknown;
  cause?: unknown;
  stack?: unknown;
}

/**
 * What may be logged about an error that can come from a database query. Drizzle's
 * `DrizzleQueryError` carries the SQL text and every bound parameter (`params`, also inside its
 * `message`), which may hold player texts, e-mails or hashes. Such an error is reduced to its name,
 * the SQLSTATE and the driver's own message (no DETAIL, no parameters); any other value is
 * returned unchanged, so ordinary errors keep their stack.
 */
export function loggableError(error: unknown): unknown {
  if (typeof error !== 'object' || error === null) return error;
  const candidate = error as QueryErrorLike;
  if (!('params' in candidate) && !('query' in candidate)) return error;
  const cause =
    typeof candidate.cause === 'object' && candidate.cause !== null
      ? (candidate.cause as QueryErrorLike)
      : undefined;
  const code = typeof cause?.code === 'string' ? cause.code : candidate.code;
  return {
    type: typeof candidate.name === 'string' ? candidate.name : 'Error',
    ...(typeof code === 'string' ? { code } : {}),
    ...(typeof cause?.message === 'string' ? { message: cause.message } : {}),
  };
}
