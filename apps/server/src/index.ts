/**
 * Server entrypoint: config -> content bundle -> migrations -> metrics listener -> repositories
 * + token service -> Colyseus (zone room, /health, /api).
 * Any startup failure exits non-zero (fail fast); SIGTERM/SIGINT dispose rooms, then close
 * the metrics listener and the database pool.
 */
import { GAME_MODULES } from '@ronnage/sim';
import { createGameServer } from './app';
import { type Config, DEV_JWT_SECRET, loadConfig } from './config';
import { defaultZoneId, loadContentBundle } from './content';
import { createLogger, type Logger } from './logger';
import { createAccessTokenService } from './auth/tokens';
import { DEFAULT_HTTP_RATE_LIMITS, scaleRateLimits } from './http/rate-limit';
import { createMetrics, createMetricsServer } from './metrics';
import {
  createAccountRepository,
  createCharacterRepository,
  createDatabase,
  createSessionRepository,
} from './persistence';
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

  const tokens = createAccessTokenService({
    secret: config.JWT_SECRET,
    ttlS: config.ACCESS_TOKEN_TTL_S,
  });
  const characters = createCharacterRepository(database.db);
  if (config.NODE_ENV !== 'production' && config.JWT_SECRET === DEV_JWT_SECRET) {
    log.warn('JWT_SECRET is not set: using the insecure development default');
  }

  const rateLimitScale = config.HTTP_RATE_LIMIT_SCALE;
  if (rateLimitScale > 1) {
    log.warn(
      { scale: rateLimitScale },
      'HTTP_RATE_LIMIT_SCALE > 1: HTTP API rate limits are relaxed (development/load tests only)',
    );
  }

  const gameServer = createGameServer({
    zoneId: defaultZoneId(content),
    content,
    modules: GAME_MODULES,
    tickRateHz: config.TICK_RATE_HZ,
    serverVersion: APP_VERSION,
    logger: log,
    metrics,
    tokens,
    characters,
    reconnectWindowS: config.RECONNECT_WINDOW_S,
    autosaveIntervalS: config.AUTOSAVE_INTERVAL_S,
    pingDb: () => database.ping(),
    gracefulShutdown: true,
    api: {
      accounts: createAccountRepository(database.db),
      sessions: createSessionRepository(database.db),
      characters,
      tokens,
      content,
      metrics,
      logger: log,
      settings: {
        serverVersion: APP_VERSION,
        refreshTokenTtlS: config.REFRESH_TOKEN_TTL_S,
        refreshReuseGraceS: config.REFRESH_REUSE_GRACE_S,
        cookieSecure: config.COOKIE_SECURE,
        rateLimits: scaleRateLimits(DEFAULT_HTTP_RATE_LIMITS, rateLimitScale),
      },
    },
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
