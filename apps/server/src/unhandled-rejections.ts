/**
 * A promise nobody awaited must not end the game for everybody: without a listener Node turns its rejection into an
 * uncaught exception, and Colyseus then shuts the server down. One request with a header Colyseus cannot parse is
 * enough for that; so far only a listener of an optional package (`@pm2/io`) stood in between.
 *
 * Still ends the process: a failed start (index.ts registers this just before it listens), an exception thrown outside
 * a promise (it may have left the state half changed; Colyseus saves everybody and exits) and the signals.
 */
import { type Logger, loggableError } from './logger';

export function logUnhandledRejections(log: Logger): void {
  process.on('unhandledRejection', (reason) => {
    log.error({ err: loggableError(reason) }, 'unhandled promise rejection');
  });
}
