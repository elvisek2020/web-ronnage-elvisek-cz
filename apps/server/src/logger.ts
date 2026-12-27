import { pino, stdSerializers, type Logger } from 'pino';
import type { Config } from './config';
import { APP_VERSION } from './version';

export type { Logger };

/** JSON logs to stdout; pretty-printed only for interactive local development. */
export function createLogger(config: Pick<Config, 'LOG_LEVEL' | 'NODE_ENV'>): Logger {
  const pretty = config.NODE_ENV === 'development' && process.stdout.isTTY;
  return pino({
    level: config.LOG_LEVEL,
    base: { service: 'ronnage-server', version: APP_VERSION },
    serializers: { err: serializedError },
    ...(pretty ? { transport: { target: 'pino-pretty' } } : {}),
  });
}

/** Causes of causes that are looked through; what lies deeper is left out. */
const MAX_CAUSES = 5;

/** Every `err` of a log line: a call that forgets `loggableError` writes no parameters of a query either. */
function serializedError(error: unknown): unknown {
  const safe = loggableError(error);
  return safe instanceof Error ? stdSerializers.err(safe) : safe;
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
 * the SQLSTATE and the driver's own message (no DETAIL, no parameters), also as the `cause` of another
 * one; any other value is returned unchanged, so ordinary errors keep their stack.
 */
export function loggableError(error: unknown, depth = 0): unknown {
  if (typeof error !== 'object' || error === null) return error;
  const candidate = error as QueryErrorLike;
  if (!('params' in candidate) && !('query' in candidate)) {
    // pino writes the message and the stack of every cause.
    const inner = depth < MAX_CAUSES ? loggableError(candidate.cause, depth + 1) : undefined;
    if (inner === candidate.cause) return error;
    const { name, message, stack } = candidate;
    return { type: name, message, stack, cause: inner };
  }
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
