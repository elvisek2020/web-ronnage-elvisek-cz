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
import { createEmailVerificationGate } from './auth/email-verification';
import { createAccessTokenService } from './auth/tokens';
import { CharacterSaveBarrier } from './characters/save-barrier';
import { DEFAULT_HTTP_RATE_LIMITS, scaleRateLimits } from './http/rate-limit';
import {
  buildVerificationEmail,
  createMailer,
  createMailTranslator,
  mailerOptionsFromConfig,
  VERIFICATION_EMAIL_I18N_KEYS,
} from './mail';
import { createMetrics, createMetricsServer } from './metrics';
import {
  createAccountRepository,
  createCharacterRepository,
  createDatabase,
  createEmailVerificationRepository,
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
  const accounts = createAccountRepository(database.db);

  // M4.1 (ADR 0011): e-mail verification. The translator fails fast on missing e-mail texts; the
  // SMTP check only logs (a mail server outage must not keep the game down).
  const translate = createMailTranslator(content.i18n.cs, VERIFICATION_EMAIL_I18N_KEYS);
  const mailer = createMailer(mailerOptionsFromConfig(config), log, config.NODE_ENV);
  const emailGate = createEmailVerificationGate(accounts, config.EMAIL_VERIFICATION_REQUIRED);
  log.info(
    { required: config.EMAIL_VERIFICATION_REQUIRED, transport: mailer.transport },
    'e-mail verification configured',
  );
  if (!config.EMAIL_VERIFICATION_REQUIRED) {
    log.warn(
      'EMAIL_VERIFICATION_REQUIRED=false: accounts can play without confirming their e-mail',
    );
  }
  if (mailer.transport === 'smtp') {
    // verifyConnection never throws and logs one sanitized warn itself when the check fails.
    void mailer.verifyConnection();
  }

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
    emailGate,
    reconnectWindowS: config.RECONNECT_WINDOW_S,
    autosaveIntervalS: config.AUTOSAVE_INTERVAL_S,
    // M4.2 §7.2: one per process; createGameServer hands it to the HTTP API too.
    saveBarrier: new CharacterSaveBarrier(),
    pingDb: () => database.ping(),
    gracefulShutdown: true,
    api: {
      accounts,
      sessions: createSessionRepository(database.db),
      emailVerifications: createEmailVerificationRepository(database.db),
      mailer,
      composeVerificationEmail: (input) => buildVerificationEmail(input, translate),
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
        emailVerification: {
          required: config.EMAIL_VERIFICATION_REQUIRED,
          tokenTtlS: config.EMAIL_VERIFICATION_TTL_S,
          publicBaseUrl: config.PUBLIC_BASE_URL,
          resendCooldownS: config.EMAIL_RESEND_COOLDOWN_S,
          resendMaxPerDay: config.EMAIL_RESEND_MAX_PER_DAY,
        },
      },
    },
  });
  gameServer.onBeforeShutdown(() => log.info('shutting down'));
  gameServer.onShutdown(async () => {
    metricsServer.close();
    mailer.close();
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
