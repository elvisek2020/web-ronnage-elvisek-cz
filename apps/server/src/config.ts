import { BOTS_API_LIMITS } from '@ronnage/protocol/bots-service';
import { z } from 'zod';

/**
 * Used only when NODE_ENV is not `production` and JWT_SECRET is unset (local `pnpm dev`, tests).
 * Production refuses to start without JWT_SECRET.
 */
export const DEV_JWT_SECRET = 'ronnage-dev-only-insecure-jwt-secret-do-not-use-in-prod';

/** Minimum JWT_SECRET length (HS256 key; generate with `openssl rand -base64 48`). */
export const JWT_SECRET_MIN_LENGTH = 32;

const Seconds = (fallback: number) => z.coerce.number().int().min(1).default(fallback);

/** Empty string counts as unset (compose passes `${VAR:-}` as ""). */
const OptionalString = z
  .string()
  .optional()
  .transform((value) => (value === undefined || value.trim() === '' ? undefined : value.trim()));

/** `true` | `false` (also `1`/`0`, `yes`/`no`, any case); empty = default. Anything else is a config error. */
export const BooleanFlag = (fallback: boolean) =>
  z
    .string()
    .optional()
    .transform((value, ctx) => {
      const normalized = value?.trim().toLowerCase() ?? '';
      if (normalized === '') return fallback;
      if (['true', '1', 'yes'].includes(normalized)) return true;
      if (['false', '0', 'no'].includes(normalized)) return false;
      ctx.addIssue({ code: 'custom', message: 'must be true or false' });
      return z.NEVER;
    });

/** Transport security of the SMTP connection (M4.1, ADR 0011 §6), derived from SMTP_USE_TLS. */
export type SmtpSecurity = 'starttls' | 'tls' | 'none';

/** Port of implicit TLS (SMTPS); with SMTP_USE_TLS=true every other port uses STARTTLS. */
export const SMTP_IMPLICIT_TLS_PORT = 465;
/** SMTP_PORT when unset: submission with STARTTLS (SMTP_USE_TLS=true) or plain SMTP (false). */
export const DEFAULT_SMTP_PORT_TLS = 587;
export const DEFAULT_SMTP_PORT_PLAIN = 25;

/**
 * SMTP_USE_TLS=true: implicit TLS on port 465, STARTTLS (required) on any other port;
 * SMTP_USE_TLS=false: plain SMTP without TLS (dev mail sinks only).
 */
export function smtpSecurityOf(useTls: boolean, port: number): SmtpSecurity {
  if (!useTls) return 'none';
  return port === SMTP_IMPLICIT_TLS_PORT ? 'tls' : 'starttls';
}

/** Variables replaced by SMTP_USE_TLS / SMTP_VALIDATE_CERTS (startup error if still set). */
export const REPLACED_SMTP_VARIABLES = {
  SMTP_SECURITY: 'SMTP_USE_TLS (true = STARTTLS, or implicit TLS on port 465; false = no TLS)',
  SMTP_VERIFY_CERT: 'SMTP_VALIDATE_CERTS (true/false)',
} as const;

/** PUBLIC_BASE_URL when unset outside production (the dev compose entrypoint). */
export const DEV_PUBLIC_BASE_URL = 'http://127.0.0.1:8080';

/**
 * Server configuration from environment variables, validated at startup (fail fast).
 * Defaults are for local development; docker-compose / .env override them.
 * Relative paths resolve against process.cwd().
 */
const BaseConfigSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  /** Colyseus + /health listener; the only port reachable through the public entrypoint (via /ws/ and /health). */
  PORT: z.coerce.number().int().min(1).max(65535).default(2567),
  /** Separate listener for GET /metrics; never proxied by the public entrypoint. */
  METRICS_PORT: z.coerce.number().int().min(1).max(65535).default(9464),
  /**
   * Bind address of the metrics listener (defaults to HOST). Compose sets a hostname that only
   * resolves on the observability network, so containers on other networks (the public client
   * nginx) cannot reach /metrics.
   */
  METRICS_HOST: z.string().min(1).optional(),
  DATABASE_URL: z.url().default('postgres://ronnage:ronnage@localhost:5432/ronnage'),
  CONTENT_BUNDLE: z.string().min(1).default('content/dist/content.bundle.json'),
  /** Folder with drizzle-kit generated SQL migrations (applied at startup). */
  MIGRATIONS_DIR: z.string().min(1).default('drizzle'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  TICK_RATE_HZ: z.coerce.number().int().min(1).max(60).default(10),

  // --- auth (M1, ADR 0005) ---------------------------------------------------------------
  /** HS256 secret of access tokens. Required in production; empty counts as unset. */
  JWT_SECRET: z
    .string()
    .optional()
    .transform((value) => (value === '' ? undefined : value))
    .pipe(z.string().min(JWT_SECRET_MIN_LENGTH).optional()),
  /** Access token (JWT) lifetime. */
  ACCESS_TOKEN_TTL_S: Seconds(900),
  /** Refresh token (cookie + session row) lifetime; each rotation starts a new period. */
  REFRESH_TOKEN_TTL_S: Seconds(30 * 24 * 3600),
  /**
   * Reuse of a refresh token rotated less than this ago answers `refresh_conflict` (concurrent
   * refresh from another tab) instead of revoking the whole session family.
   */
  REFRESH_REUSE_GRACE_S: z.coerce.number().int().min(0).max(60).default(10),
  /**
   * `Secure` flag of the refresh cookie. `auto`: set when the request arrived over HTTPS
   * (`X-Forwarded-Proto: https` from the proxy chain, or a TLS socket).
   */
  COOKIE_SECURE: z.enum(['auto', 'true', 'false']).default('auto'),

  // --- zone (M1, ADR 0006) ---------------------------------------------------------------
  /** Seconds a dropped client may reconnect while its character stays in the world (0 = off). */
  RECONNECT_WINDOW_S: z.coerce.number().int().min(0).max(300).default(20),
  /** Periodic save of every present character's position (0 = only on leave/shutdown). */
  AUTOSAVE_INTERVAL_S: z.coerce.number().int().min(0).max(3600).default(60),

  // --- load testing (M2) -----------------------------------------------------------------
  /**
   * Multiplies the `max` of every HTTP API rate limit (DEFAULT_HTTP_RATE_LIMITS), so a bot run
   * can register/log in dozens of accounts from one address. 1 = production limits. Only the
   * dev compose override raises it (docs/milestones/M2.md §6.6).
   */
  HTTP_RATE_LIMIT_SCALE: z.coerce.number().int().min(1).max(1000).default(1),

  // --- e-mail verification (M4.1, ADR 0011) ----------------------------------------------
  /**
   * true (default): an account must confirm its e-mail before it may list/create characters or
   * join the zone, and registration sends a verification e-mail. false: everything works as
   * before M4.1 and no e-mail is sent (local experiments only).
   */
  EMAIL_VERIFICATION_REQUIRED: BooleanFlag(true),
  /** Validity of a verification link in seconds (default 24 h; 5 min – 7 days). */
  EMAIL_VERIFICATION_TTL_S: z.coerce
    .number()
    .int()
    .min(300)
    .max(7 * 24 * 3600)
    .default(24 * 3600),
  /** Minimum seconds between two verification e-mails of one account (registration counts). */
  EMAIL_RESEND_COOLDOWN_S: z.coerce.number().int().min(10).max(3600).default(60),
  /** Maximum verification e-mails per account within 24 h (registration counts). */
  EMAIL_RESEND_MAX_PER_DAY: z.coerce.number().int().min(1).max(100).default(5),
  /**
   * Public origin of the game as players open it (scheme + host [+ port], optional path prefix,
   * no trailing slash), used for the link in the e-mail: `${PUBLIC_BASE_URL}/verify-email#token=…`
   * (token in the URL fragment, so it never reaches an access log).
   * Required with NODE_ENV=production and EMAIL_VERIFICATION_REQUIRED=true; otherwise defaults to
   * DEV_PUBLIC_BASE_URL (`pnpm dev` sets the Vite origin).
   */
  PUBLIC_BASE_URL: OptionalString.pipe(
    z
      .url({ protocol: /^https?$/, error: 'must be an http(s) URL' })
      .refine((url) => !url.includes('?') && !url.includes('#'), 'must not contain ? or #')
      .transform((url) => url.replace(/\/+$/, ''))
      .optional(),
  ),
  /**
   * SMTP server. Empty: no e-mail is sent; outside production the verification link is logged
   * (info) instead, in production with EMAIL_VERIFICATION_REQUIRED=true the server refuses to start.
   */
  SMTP_HOST: OptionalString,
  /** Default by SMTP_USE_TLS: true 587 (STARTTLS), false 25. Port 465 means implicit TLS. */
  SMTP_PORT: OptionalString.pipe(z.optional(z.coerce.number<string>().int().min(1).max(65535))),
  /** Empty user = no SMTP AUTH. */
  SMTP_USER: OptionalString,
  /** Never logged. Must be empty when SMTP_USER is empty. */
  SMTP_PASSWORD: OptionalString,
  /** Sender address (envelope + From header); required when SMTP_HOST is set. */
  SMTP_FROM: OptionalString.pipe(z.email({ error: 'must be an e-mail address' }).optional()),
  /** Display name of the sender. */
  SMTP_FROM_NAME: OptionalString.transform((value) => value ?? 'RonnAge'),
  /**
   * TLS to the relay (default true): STARTTLS (required) on 587 or any port other than 465,
   * implicit TLS on 465. false = plain SMTP, only for dev mail sinks.
   */
  SMTP_USE_TLS: BooleanFlag(true),
  /**
   * Validate the relay certificate (default true). false skips the check, e.g. for an internal
   * relay addressed by IP whose certificate names only its host name, or a self-signed one.
   */
  SMTP_VALIDATE_CERTS: BooleanFlag(true),
  // --- operations (P1, docs/milestones/P1.md §3.7, §5) -------------------------------------
  /** Validity of a password reset link in seconds (ADR 0018; default 1 h, 10 min – 24 h). */
  PASSWORD_RESET_TTL_S: z.coerce
    .number()
    .int()
    .min(600)
    .max(24 * 3600)
    .default(3600),
  /** Minimum seconds between two reset e-mails of one account (per account, never scaled). */
  PASSWORD_RESET_COOLDOWN_S: z.coerce.number().int().min(10).max(3600).default(60),
  /** Maximum reset e-mails per account within 24 h (per account, never scaled). */
  PASSWORD_RESET_MAX_PER_DAY: z.coerce.number().int().min(1).max(100).default(5),
  /** Bug reports older than this are deleted by the housekeeping job (ADR 0019; default 90 days). */
  BUG_REPORT_RETENTION_DAYS: z.coerce.number().int().min(7).max(3650).default(90),
  /**
   * M4.7 (ADR 0024): how often the zone room re-reads role, ban and mute of the connected
   * accounts, so operator CLI bans and mutes reach live connections; 0 = off. Default 15 s.
   */
  MODERATION_POLL_INTERVAL_S: z.coerce.number().int().min(0).max(3600).default(15),
  /**
   * M4.7: resolved (actioned/dismissed) player reports older than this are deleted by the
   * housekeeping job (default 180 days; unresolved reports are kept).
   */
  PLAYER_REPORT_RETENTION_DAYS: z.coerce.number().int().min(7).max(3650).default(180),
  /**
   * M5 (ADR 0028): housekeeping deletes `loot_claim` rows older than this. Keys contain the room
   * instance id, so a claim only matters while its room runs; a day is plenty, a week leaves time
   * for investigations.
   */
  LOOT_CLAIM_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(7),
  /**
   * M6.1 (ADR 0051): housekeeping deletes finished daily contracts (`character_quest_done`) whose
   * contract day is older than this and whose XP is paid. At least 2: the current and the previous
   * day decide what a character can still take. Finished quests are never deleted.
   */
  QUEST_DAILY_RETENTION_DAYS: z.coerce.number().int().min(2).max(365).default(30),
  /** Period of the housekeeping job (retention, stale reset tokens); default 6 h, 5 min – 24 h. */
  HOUSEKEEPING_INTERVAL_S: z.coerce
    .number()
    .int()
    .min(300)
    .max(24 * 3600)
    .default(6 * 3600),

  // --- P1.2 (ADR 0026, docs/milestones/P1.2.md §6) ---
  /**
   * How often the server re-reads the open maintenance window written by the operator CLI
   * (`maintenance announce|cancel`); 0 = off (announcements then never reach the server). Default 5 s.
   */
  MAINTENANCE_POLL_INTERVAL_S: z.coerce.number().int().min(0).max(300).default(5),
  /**
   * Upper bound of the final saves when a maintenance window closes the zone or SIGTERM drains it
   * (stays below compose `stop_grace_period: 30s`). Default 20 s.
   */
  MAINTENANCE_DRAIN_TIMEOUT_S: z.coerce.number().int().min(1).max(25).default(20),
  /** Server telemetry (level bands, deaths, funnel, sessions, players per area, heat map). */
  TELEMETRY_ENABLED: BooleanFlag(true),
  /** Players-per-area gauge and heat map sampling period. Default 10 s. */
  TELEMETRY_SAMPLE_INTERVAL_S: z.coerce.number().int().min(1).max(600).default(10),
  /** How often the aggregated heat map is upserted into `telemetry_heat`. Default 5 min. */
  TELEMETRY_HEAT_FLUSH_INTERVAL_S: z.coerce.number().int().min(10).max(3600).default(300),
  /** Heat map rows older than this are deleted by the housekeeping job. Default 90 days. */
  TELEMETRY_RETENTION_DAYS: z.coerce.number().int().min(7).max(3650).default(90),
  // --- M5.1 (ADR 0033, docs/milestones/M5.1.md §6.6) ---
  /**
   * How often the zone room evaluates the event schedule (XP boost windows, scheduled invasions)
   * and applies `events` CLI requests from `event_request`; 0 = off (no schedule at all, CLI
   * requests never reach the server; GM commands and the expiry of a manual boost still work).
   * Default 5 s.
   */
  EVENTS_POLL_INTERVAL_S: z.coerce.number().int().min(0).max(300).default(5),
  /**
   * Automatic invasions and XP boost windows from content/events.yaml `schedule` / `xp_boost.windows`
   * (false: only GM and CLI start events, e.g. on a test server). Default true.
   */
  EVENTS_SCHEDULE_ENABLED: BooleanFlag(true),
  // --- P1 (ADR 0095, docs/milestones/T1.md §7.3) ---
  /**
   * Moves the time of the world (sea, day and night, people who walk) forwards by this many seconds, so a test need not wait for the water.
   * The day of the contracts and of the finds stays the real one. **Tests only:** in production refused unless PUBLIC_BASE_URL is this very
   * machine, which is how a local compose stack runs (docker-compose.prod.yml pins 0).
   */
  WORLD_CLOCK_OFFSET_S: z.coerce.number().int().min(0).max(86_400).default(0),
  // --- G1 (ADR 0098, docs/milestones/G1.md) ---
  /** Most guests in the world at once, 0 = this server has no guests (no button either). The staff can close the door in the game besides. 10 = measured for the land of beginners (docs/modules/guests.md). */
  GUESTS_MAX: z.coerce.number().int().min(0).max(50).default(10),
  /** Most new guests in 24 hours, all addresses together; 0 = nobody new, those who have a character play on. */
  GUESTS_PER_DAY: z.coerce.number().int().min(0).max(5000).default(200),
  // --- M4.19 (ADR 0064, docs/milestones/M4.19.md §3) ---
  /**
   * Shared secret of the service `bots` (`apps/bots`), at least 32 characters. Empty = the bots of the
   * server do not exist: no internal listener, no bot may join, the panel says how to enable them.
   * Never logged; must not equal JWT_SECRET.
   */
  BOTS_SERVICE_TOKEN: OptionalString.pipe(
    z
      .string()
      .min(BOTS_API_LIMITS.minTokenLength, {
        error: `must have at least ${BOTS_API_LIMITS.minTokenLength} characters (openssl rand -hex 32)`,
      })
      .optional(),
  ),
  /** Internal listener of the bots service; never proxied by the public entrypoint. */
  BOTS_API_PORT: z.coerce.number().int().min(1).max(65535).default(9465),
  /**
   * Bind address of that listener (default HOST). Compose sets a hostname that resolves only on the
   * network `ronnage_bots`, like METRICS_HOST.
   */
  BOTS_API_HOST: OptionalString,

  /** Replaced variables: read only to refuse a stale .env with a clear message (see superRefine). */
  SMTP_SECURITY: OptionalString,
  SMTP_VERIFY_CERT: OptionalString,
});

/** Nobody else can open such an address: a server behind it is a test. */
export function isLoopbackUrl(url: string | undefined): boolean {
  if (url === undefined || !URL.canParse(url)) return false;
  const { hostname } = new URL(url);
  return hostname === 'localhost' || hostname === '[::1]' || /^127(?:\.\d+){3}$/.test(hostname);
}

export const ConfigSchema = BaseConfigSchema.superRefine((config, ctx) => {
  const production = config.NODE_ENV === 'production';
  if (production && config.JWT_SECRET === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['JWT_SECRET'],
      message: `JWT_SECRET is required in production (at least ${JWT_SECRET_MIN_LENGTH} characters)`,
    });
  }
  if (production && config.WORLD_CLOCK_OFFSET_S !== 0 && !isLoopbackUrl(config.PUBLIC_BASE_URL)) {
    ctx.addIssue({
      code: 'custom',
      path: ['WORLD_CLOCK_OFFSET_S'],
      message: 'WORLD_CLOCK_OFFSET_S is only for tests on this machine; production must keep 0',
    });
  }
  // M4.1 (ADR 0011 §6): production with verification must be able to send real e-mails.
  if (production && config.EMAIL_VERIFICATION_REQUIRED) {
    if (config.SMTP_HOST === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['SMTP_HOST'],
        message:
          'SMTP_HOST is required in production while EMAIL_VERIFICATION_REQUIRED=true (verification e-mails must be sent)',
      });
    }
  }
  // Every e-mail link (verification M4.1, password reset P1) is built from PUBLIC_BASE_URL. In
  // production it must never fall back to the development origin: required with verification on
  // and whenever SMTP is configured (password reset is enabled with any working mailer).
  if (
    production &&
    config.PUBLIC_BASE_URL === undefined &&
    (config.EMAIL_VERIFICATION_REQUIRED || config.SMTP_HOST !== undefined)
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['PUBLIC_BASE_URL'],
      message: config.EMAIL_VERIFICATION_REQUIRED
        ? 'PUBLIC_BASE_URL is required in production while EMAIL_VERIFICATION_REQUIRED=true (e.g. https://ronnage.example.com)'
        : 'PUBLIC_BASE_URL is required in production when SMTP_HOST is set (password reset links, e.g. https://ronnage.example.com)',
    });
  }
  if (config.BOTS_SERVICE_TOKEN !== undefined && config.BOTS_SERVICE_TOKEN === config.JWT_SECRET) {
    ctx.addIssue({
      code: 'custom',
      path: ['BOTS_SERVICE_TOKEN'],
      message: 'BOTS_SERVICE_TOKEN must not be the same as JWT_SECRET',
    });
  }
  if (config.SMTP_HOST !== undefined && config.SMTP_FROM === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['SMTP_FROM'],
      message: 'SMTP_FROM is required when SMTP_HOST is set',
    });
  }
  for (const [name, replacement] of Object.entries(REPLACED_SMTP_VARIABLES)) {
    if (config[name as keyof typeof REPLACED_SMTP_VARIABLES] !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: [name],
        message: `${name} was replaced by ${replacement}; rename it in .env`,
      });
    }
  }
  if (config.SMTP_PASSWORD !== undefined && config.SMTP_USER === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['SMTP_PASSWORD'],
      message: 'SMTP_PASSWORD is set but SMTP_USER is empty',
    });
  }
}).transform(
  ({ SMTP_SECURITY: _replacedSecurity, SMTP_VERIFY_CERT: _replacedVerify, ...config }) => ({
    ...config,
    JWT_SECRET: config.JWT_SECRET ?? DEV_JWT_SECRET,
    PUBLIC_BASE_URL: config.PUBLIC_BASE_URL ?? DEV_PUBLIC_BASE_URL,
    SMTP_PORT:
      config.SMTP_PORT ?? (config.SMTP_USE_TLS ? DEFAULT_SMTP_PORT_TLS : DEFAULT_SMTP_PORT_PLAIN),
  }),
);

export type Config = z.output<typeof ConfigSchema>;

export class ConfigError extends Error {
  override name = 'ConfigError';
}

/**
 * Throws a ConfigError listing every invalid variable. Messages name variables only, never their
 * values (SMTP_PASSWORD and JWT_SECRET must not reach the logs).
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = ConfigSchema.safeParse(env);
  if (!result.success) {
    throw new ConfigError(`Invalid server configuration:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
