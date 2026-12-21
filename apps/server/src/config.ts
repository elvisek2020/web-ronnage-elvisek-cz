import { z } from 'zod';

/**
 * Used only when NODE_ENV is not `production` and JWT_SECRET is unset (local `pnpm dev`, tests).
 * Production refuses to start without JWT_SECRET.
 */
export const DEV_JWT_SECRET = 'ronnage-dev-only-insecure-jwt-secret-do-not-use-in-prod';

/** Minimum JWT_SECRET length (HS256 key; generate with `openssl rand -base64 48`). */
export const JWT_SECRET_MIN_LENGTH = 32;

const Seconds = (fallback: number) => z.coerce.number().int().min(1).default(fallback);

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
});

export const ConfigSchema = BaseConfigSchema.superRefine((config, ctx) => {
  if (config.NODE_ENV === 'production' && config.JWT_SECRET === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['JWT_SECRET'],
      message: `JWT_SECRET is required in production (at least ${JWT_SECRET_MIN_LENGTH} characters)`,
    });
  }
}).transform((config) => ({ ...config, JWT_SECRET: config.JWT_SECRET ?? DEV_JWT_SECRET }));

export type Config = z.output<typeof ConfigSchema>;

export class ConfigError extends Error {
  override name = 'ConfigError';
}

/** Throws a ConfigError listing every invalid variable. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = ConfigSchema.safeParse(env);
  if (!result.success) {
    throw new ConfigError(`Invalid server configuration:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
