import { z } from 'zod';

/**
 * Server configuration from environment variables, validated at startup (fail fast).
 * Defaults are for local development; docker-compose / .env override them.
 * Relative paths resolve against process.cwd().
 */
export const ConfigSchema = z.object({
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
});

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
