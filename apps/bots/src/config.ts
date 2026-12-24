/**
 * Configuration of the service `bots` (M4.19, ADR 0064, docs/milestones/M4.19.md §5), validated at startup.
 * It decides nothing about the bots: how many, when and what they do comes from the game server.
 */
import { BOTS_API_LIMITS } from '@ronnage/protocol/bots-service';
import { z } from 'zod';

const Origin = (fallback: string) =>
  z
    .url({ protocol: /^https?$/, error: 'must be an http(s) URL' })
    .transform((url) => url.replace(/\/+$/, ''))
    .default(fallback);

export const ConfigSchema = z.object({
  /** The same secret as in the server. Never logged. */
  BOTS_SERVICE_TOKEN: z.string().min(BOTS_API_LIMITS.minTokenLength, {
    error: `must have at least ${BOTS_API_LIMITS.minTokenLength} characters, the same as in the server`,
  }),
  /** Internal listener of the server (`BOTS_API_HOST:BOTS_API_PORT` there). */
  BOTS_API_URL: Origin('http://127.0.0.1:9465'),
  /** Public entrypoint the bots play through, like a browser (`/ws`). */
  BOTS_GAME_URL: Origin('http://127.0.0.1:8080'),
  /** Loopback listener of the container healthcheck. */
  BOTS_HEALTH_PORT: z.coerce.number().int().min(1).max(65535).default(9466),
  CONTENT_BUNDLE: z.string().min(1).default('content/dist/content.bundle.json'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});
export type Config = z.output<typeof ConfigSchema>;

export class ConfigError extends Error {
  override name = 'ConfigError';
}

/** Messages name variables only, never their values. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = ConfigSchema.safeParse(env);
  if (!result.success) {
    throw new ConfigError(`Invalid configuration of the bots:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
