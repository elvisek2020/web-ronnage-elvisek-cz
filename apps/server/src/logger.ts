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
