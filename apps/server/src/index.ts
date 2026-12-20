/**
 * Server entrypoint: config -> content bundle -> migrations -> metrics listener -> Colyseus.
 * Any startup failure exits non-zero (fail fast); SIGTERM/SIGINT dispose rooms, then close
 * the metrics listener and the database pool.
 */
import { GAME_MODULES } from '@ronnage/sim';
import { createGameServer } from './app';
import { type Config, loadConfig } from './config';
import { defaultZoneId, loadContentBundle } from './content';
import { createLogger, type Logger } from './logger';
import { createMetrics, createMetricsServer } from './metrics';
import { createDatabase } from './persistence';
import { APP_VERSION } from './version';

async function main(config: Config, log: Logger): Promise<void> {
  const content = await loadContentBundle(config.CONTENT_BUNDLE);
  log.info({ path: config.CONTENT_BUNDLE }, 'content bundle loaded');

  const database = createDatabase(config.DATABASE_URL);
  await database.migrate(config.MIGRATIONS_DIR);
  log.info({ dir: config.MIGRATIONS_DIR }, 'database migrations applied');

  const metrics = createMetrics();
  const metricsServer = createMetricsServer(metrics.registry);
  await new Promise<void>((resolve, reject) => {
    metricsServer
      .once('error', reject)
      .listen(config.METRICS_PORT, config.METRICS_HOST ?? config.HOST, resolve);
  });

  const gameServer = createGameServer({
    zoneId: defaultZoneId(content),
    content,
    modules: GAME_MODULES,
    tickRateHz: config.TICK_RATE_HZ,
    serverVersion: APP_VERSION,
    logger: log,
    metrics,
    pingDb: () => database.ping(),
    gracefulShutdown: true,
  });
  gameServer.onBeforeShutdown(() => log.info('shutting down'));
  gameServer.onShutdown(async () => {
    metricsServer.close();
    await database.close();
    log.info('server stopped');
  });
  await gameServer.listen(config.PORT, config.HOST);

  log.info({ port: config.PORT, metricsPort: config.METRICS_PORT }, 'server listening');
}

function fail(log: Logger, error: unknown): never {
  log.fatal({ err: error }, 'server failed to start');
  process.exit(1);
}

let config: Config;
try {
  config = loadConfig();
} catch (error) {
  fail(createLogger({ LOG_LEVEL: 'info', NODE_ENV: 'production' }), error);
}
const log = createLogger(config);
main(config, log).catch((error: unknown) => fail(log, error));
