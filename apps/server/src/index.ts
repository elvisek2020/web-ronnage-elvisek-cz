/**
 * Server entrypoint: config -> content bundle -> migrations -> metrics listener -> repositories
 * + token service -> Colyseus (zone room, /health, /api).
 * Any startup failure exits non-zero (fail fast); SIGTERM/SIGINT dispose rooms, then close
 * the metrics listener and the database pool.
 */
import { GAME_MODULES } from '@ronnage/sim';
import { accountsAdminRulesOf } from './accounts-admin';
import { createGameServer, listen } from './app';
import { type Config, DEV_JWT_SECRET, loadConfig } from './config';
import { loadContent, startZoneId } from './content';
import { createLogger, type Logger } from './logger';
import { createEmailVerificationGate } from './auth/email-verification';
import { withCurrentCredentials } from './auth/current-credentials';
import { createAccessTokenService } from './auth/tokens';
import { createBotsApiServer, createBotsDirector, isOwnAddress, refuseOnAddress } from './bots'; // M4.19
import { CharacterDeletionGate } from './characters/presence-gate';
import { CharacterSaveBarrier } from './characters/save-barrier';
import { DEFAULT_HTTP_RATE_LIMITS, scaleRateLimits } from './http/rate-limit';
import { startHousekeeping } from './housekeeping';
import {
  buildPasswordResetEmail,
  buildVerificationEmail,
  createMailer,
  createMailTranslator,
  mailerOptionsFromConfig,
  SERVER_I18N_KEYS,
} from './mail';
import { createMaintenanceMonitor } from './maintenance';
import { createMetrics, createMetricsServer } from './metrics';
import {
  createAccountRepository,
  createAccountsAdminRepository,
  createAccountSettingsRepository,
  createBotRepository,
  createBugReportRepository,
  createCharacterRepository,
  createDatabase,
  createDiscoveryRepository,
  createEmailVerificationRepository,
  createHotbarRepository,
  createInventoryRepository,
  createEventRepository,
  createGuestRepository,
  createHallOfFameRepository,
  createMaintenanceRepository,
  createModerationRepository,
  createPasswordResetRepository,
  createQuestRepository,
  createSessionRepository,
  createTelemetryHeatRepository,
  loadGuestsOpen,
  saveGuestsOpen,
} from './persistence';
import { createGuestDoor } from './guests/door';
import { inventoryRulesOf } from './inventory';
import { createLootClaimRepository } from './persistence/inventory';
import {
  DISCOVERY_STORE,
  EVENT_STORE,
  HOTBAR_STORE,
  QUEST_STORE,
  TokenMap,
} from './rooms/host/tokens';
import { logUnhandledRejections } from './unhandled-rejections';
import { APP_VERSION } from './version';

async function main(config: Config, log: Logger): Promise<void> {
  const { bundle: content, hash: contentHash } = await loadContent(config.CONTENT_BUNDLE);
  log.info({ path: config.CONTENT_BUNDLE, contentHash }, 'content bundle loaded');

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
  const guests = createGuestRepository(database.db); // G1
  // M4.7 (ADR 0023, ADR 0024): roles, blocks, sanctions, reports, GM audit.
  // G1 (ADR 0098): without the content part `guests` nobody plays as a guest.
  const guestDoor = createGuestDoor({
    content: content.guests,
    max: content.guests ? config.GUESTS_MAX : 0,
    perDay: config.GUESTS_PER_DAY,
    open: await loadGuestsOpen(database.db),
    saveOpen: saveGuestsOpen(database.db),
    counts: guests,
  });
  const moderation = createModerationRepository(
    database.db,
    guestDoor,
    // U1 (ADR 0106): people, their characters and things for the admin.
    createAccountsAdminRepository(
      database.db,
      accountsAdminRulesOf(content, config.REFRESH_TOKEN_TTL_S),
    ),
  );
  // M5 (ADR 0027): the InventoryService (every item/currency movement = one transaction + ledger).
  const inventory = createInventoryRepository(database.db, inventoryRulesOf(content), {
    logger: log,
  });

  // M4.1 (ADR 0011): e-mail verification. The translator fails fast on missing e-mail texts; the
  // SMTP check only logs (a mail server outage must not keep the game down).
  // P1: every server-rendered key (verification + password reset e-mails) is compiled up front.
  const translate = createMailTranslator(content.i18n.cs, SERVER_I18N_KEYS);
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

  // P1 (docs/milestones/P1.md §5): retention of bug reports and stale reset tokens; M4.7 §6.6:
  // resolved player reports.
  const passwordResets = createPasswordResetRepository(database.db);
  const bugReports = createBugReportRepository(database.db);
  // P1.2 (docs/milestones/P1.2.md §5): heat map store (also cleaned by housekeeping) and the
  // maintenance window monitor (zone room notices/drain + GET /api/meta).
  const telemetryHeat = createTelemetryHeatRepository(database.db);
  // M4.10 (ADR 0037): the same repository also backs the admin menu's maintenance commands.
  const maintenanceRepository = createMaintenanceRepository(database.db);
  const maintenance = createMaintenanceMonitor({
    repository: maintenanceRepository,
    intervalMs: config.MAINTENANCE_POLL_INTERVAL_S * 1000,
    now: Date.now,
    logger: log,
    metrics,
  });
  // Completes a window whose shutdown time passed (this start ends that maintenance), first poll.
  await maintenance.start();

  // M6.1 (ADR 0051): quest logs in `character_quest` and `character_quest_done`.
  const quests = createQuestRepository(database.db);

  // One per process: the room, the HTTP API, the bots and housekeeping share them (M4.2 §7.2; M4.11, ADR 0042: the room
  // attaches itself to the gate, whoever retires a character asks it).
  const saveBarrier = new CharacterSaveBarrier();
  const characterGate = new CharacterDeletionGate();

  const sessions = createSessionRepository(database.db);
  const housekeeping = startHousekeeping({
    bugReports,
    passwordResets,
    retentionDays: config.BUG_REPORT_RETENTION_DAYS,
    playerReports: moderation,
    playerReportRetentionDays: config.PLAYER_REPORT_RETENTION_DAYS,
    telemetryHeat,
    telemetryRetentionDays: config.TELEMETRY_RETENTION_DAYS,
    // M5 (ADR 0028): loot claims are only needed while their room instance runs.
    lootClaims: createLootClaimRepository(database.db),
    lootClaimRetentionDays: config.LOOT_CLAIM_RETENTION_DAYS,
    quests,
    questDailyRetentionDays: config.QUEST_DAILY_RETENTION_DAYS,
    sessions,
    // G1 (ADR 0098): also with GUESTS_MAX=0, those from before still run out.
    ...(content.guests
      ? {
          guests: {
            repository: guests,
            gate: characterGate,
            noviceKeepDays: content.guests.novice_keep_days,
          },
        }
      : {}),
    intervalMs: config.HOUSEKEEPING_INTERVAL_S * 1000,
    now: Date.now,
    logger: log,
    metrics,
  });

  const rateLimitScale = config.HTTP_RATE_LIMIT_SCALE;
  if (rateLimitScale > 1) {
    log.warn(
      { scale: rateLimitScale },
      'HTTP_RATE_LIMIT_SCALE > 1: HTTP API rate limits are relaxed (development/load tests only)',
    );
  }

  // M4.19 (ADR 0064): the server's bots exist only with a service token (and the content part `bots`).
  const bots =
    config.BOTS_SERVICE_TOKEN !== undefined && content.bots
      ? createBotsDirector({
          repository: createBotRepository(database.db),
          tokens,
          content,
          rules: content.bots,
          zoneId: startZoneId(content),
          contentHash,
          serverVersion: APP_VERSION,
          budgetMs: 1000 / config.TICK_RATE_HZ,
          metrics,
          logger: log,
          now: Date.now,
          gate: characterGate,
          saves: saveBarrier,
        })
      : null;
  await bots?.start();

  const gameServer = createGameServer({
    zoneId: startZoneId(content),
    content,
    // M6 (M6.md §8.1): clients built from other content are refused in production, logged in dev.
    contentHash,
    enforceContentHash: config.NODE_ENV === 'production',
    // M4.20 (ADR 0082): production never plays from memory, a missing store ends the start.
    requireStores: config.NODE_ENV === 'production',
    modules: GAME_MODULES,
    tickRateHz: config.TICK_RATE_HZ,
    serverVersion: APP_VERSION,
    logger: log,
    metrics,
    // The API wraps its own (http/api.ts): a password reset ends the access tokens from before it.
    tokens: withCurrentCredentials(tokens, accounts, moderation.passwordChanges),
    characters,
    emailGate,
    reconnectWindowS: config.RECONNECT_WINDOW_S,
    autosaveIntervalS: config.AUTOSAVE_INTERVAL_S,
    saveBarrier,
    characterGate,
    moderation,
    moderationPollIntervalS: config.MODERATION_POLL_INTERVAL_S,
    // P1.2: announced maintenance and server telemetry.
    maintenance,
    maintenanceDrainTimeoutS: config.MAINTENANCE_DRAIN_TIMEOUT_S,
    maintenanceRepository, // M4.10 admin menu
    bugReports, // M4.12 admin menu inbox (same repository as the HTTP API and housekeeping)

    telemetry: {
      settings: {
        enabled: config.TELEMETRY_ENABLED,
        sampleIntervalMs: config.TELEMETRY_SAMPLE_INTERVAL_S * 1000,
        heatFlushIntervalMs: config.TELEMETRY_HEAT_FLUSH_INTERVAL_S * 1000,
      },
      heat: telemetryHeat,
    },
    // M5 (ADR 0027): InventoryService for loot pickups and inventory actions.
    inventory,
    // Stores of the features (src/features), one line each.
    stores: new TokenMap()
      // M6.2 (ADR 0040): discoveries in `character_discovery`.
      .set(DISCOVERY_STORE, createDiscoveryRepository(database.db))
      .set(QUEST_STORE, quests) // M6.1
      .set(HOTBAR_STORE, createHotbarRepository(database.db)) // M7 (ADR 0032)
      // M5.1 (ADR 0033): event runs, manual XP boosts and the `events` CLI request queue.
      .set(EVENT_STORE, createEventRepository(database.db)),
    ...(bots ? { bots } : {}), // M4.19
    eventsPollIntervalS: config.EVENTS_POLL_INTERVAL_S,
    eventsScheduleEnabled: config.EVENTS_SCHEDULE_ENABLED,
    worldClockOffsetS: config.WORLD_CLOCK_OFFSET_S,
    pingDb: () => database.ping(),
    gracefulShutdown: true,
    api: {
      accounts,
      sessions,
      emailVerifications: createEmailVerificationRepository(database.db),
      mailer,
      composeVerificationEmail: (input) => buildVerificationEmail(input, translate),
      passwordResets,
      composePasswordResetEmail: (input) => buildPasswordResetEmail(input, translate),
      bugReports,
      moderation,
      accountSettings: createAccountSettingsRepository(database.db), // M4.16
      hallOfFame: createHallOfFameRepository(database.db), // M4.19
      guests: { repository: guests, door: guestDoor, perDay: config.GUESTS_PER_DAY }, // G1
      characters,
      inventory, // M6.5: what the characters of the lobby wear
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
        passwordReset: {
          // Without a mail transport no link can arrive: the client then hides the link.
          enabled: mailer.transport !== 'disabled',
          tokenTtlS: config.PASSWORD_RESET_TTL_S,
          publicBaseUrl: config.PUBLIC_BASE_URL,
          cooldownS: config.PASSWORD_RESET_COOLDOWN_S,
          maxPerDay: config.PASSWORD_RESET_MAX_PER_DAY,
        },
      },
    },
  });
  // M4.19: own listener, never behind nginx (compose: network ronnage_bots only).
  const botsServer =
    bots && config.BOTS_SERVICE_TOKEN !== undefined
      ? createBotsApiServer({
          director: bots,
          token: config.BOTS_SERVICE_TOKEN,
          metrics,
          logger: log,
          now: Date.now,
        })
      : null;
  gameServer.onBeforeShutdown(() => log.info('shutting down'));
  gameServer.onShutdown(async () => {
    botsServer?.close();
    botsServer?.closeAllConnections();
    await bots?.stop();
    housekeeping.stop();
    maintenance.stop();
    metricsServer.close();
    mailer.close();
    await database.close();
    log.info('server stopped');
  });
  // Only from here on: before it, whatever goes wrong ends the start.
  logUnhandledRejections(log);
  await listen(gameServer, config.PORT, config.HOST);
  if (botsServer) {
    // The game never depends on the bots: a failed listener is only logged.
    botsServer
      .on('error', (err) => log.error({ err }, 'bots: internal listener failed'))
      .listen(config.BOTS_API_PORT, config.BOTS_API_HOST ?? config.HOST, () => {
        const bound = botsServer.address();
        const own = typeof bound === 'object' && bound !== null && isOwnAddress(bound.address);
        const game = gameServer.transport.server;
        if (own && game) refuseOnAddress(game, bound.address);
        log.info(
          { port: config.BOTS_API_PORT, gamePortClosed: own },
          'bots: internal listener ready',
        );
      });
  }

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
