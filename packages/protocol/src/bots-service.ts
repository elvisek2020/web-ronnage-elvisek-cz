/**
 * M4.19 (ADR 0064, docs/milestones/M4.19.md §3): the INTERNAL HTTP API between the game server and the
 * service `bots` (`apps/bots`). Own listener (`BOTS_API_PORT`), own compose network, never through nginx,
 * every request with `Authorization: Bearer <BOTS_SERVICE_TOKEN>`.
 *
 * Not part of the package index on purpose (`@ronnage/protocol/bots-service`): the browser never sees it.
 *
 * One call does both directions: the service reports its bots and learns the plan. The server decides
 * everything; the service only makes the plan true and may disappear at any time.
 *
 * FINAL CONTRACT (designer). Shapes are frozen; changes go through the integrator.
 */
import { z } from 'zod';
import { BOTS_LIMITS } from './bots';
import { CONTENT_HASH_PATTERN } from './client-messages';

export const BOTS_API_ROUTES = {
  /** `POST` `BotsSyncRequest` → 200 `BotsSyncResponse`. */
  sync: '/internal/bots/v1/sync',
  /** `POST` `BotsSessionRequest` → 200 `BotsSessionResponse`, 409 `not_wanted`, 503 `closed`. */
  session: '/internal/bots/v1/session',
} as const;

export const BOTS_API_LIMITS = {
  /** Smallest `BOTS_SERVICE_TOKEN` in characters. */
  minTokenLength: 32,
  /** JSON body of a request. */
  bodyLimitBytes: 16 * 1024,
  /** The service calls `sync` this often; the server says so in every answer (`pollMs`). */
  pollMs: 2000,
  /** Without a call for this long the server calls the service `silent`. */
  silentAfterMs: 15_000,
  /** … and ends a load test after this long. */
  lostAfterMs: 45_000,
  /** Lifetime of an access token of a bot: enough for one join. */
  accessTokenTtlS: 60,
} as const;

const Slot = z
  .number()
  .int()
  .min(0)
  .max(BOTS_LIMITS.maxBots - 1);

/** A bot in the service: on its way, in the game, or waiting before the next try. */
export const BOTS_SERVICE_BOT_STATES = ['joining', 'playing', 'waiting'] as const;
export type BotsServiceBotState = (typeof BOTS_SERVICE_BOT_STATES)[number];

export const BotsSyncRequestSchema = z.strictObject({
  /** New with every start of the service. */
  instance: z.uuid(),
  version: z.string().min(1).max(32),
  protocolVersion: z.number().int().min(0),
  contentHash: z.string().regex(CONTENT_HASH_PATTERN),
  bots: z
    .array(z.strictObject({ slot: Slot, state: z.enum(BOTS_SERVICE_BOT_STATES) }))
    .max(BOTS_LIMITS.maxBots),
  /** Failures since the last successful call, short reasons without names or tokens. */
  errors: z
    .array(
      z.strictObject({
        reason: z.string().regex(/^[a-z0-9_]{1,40}$/),
        count: z.number().int().min(1).max(10_000),
      }),
    )
    .max(20),
});
export type BotsSyncRequest = z.output<typeof BotsSyncRequestSchema>;

/**
 * What should be true now. The bots of the slots `0 … count − 1` play, all others leave. Nothing in it is
 * a deadline: the server changes the plan itself when a step or the day ends.
 */
export const BotsPlanSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('off'), count: z.literal(0) }),
  z.object({
    mode: z.literal('life'),
    count: z.number().int().min(0).max(BOTS_LIMITS.maxBots),
    /** Area ids; empty = wherever the level fits. */
    regions: z.array(z.string()),
  }),
  z.object({
    mode: z.literal('load'),
    count: z.number().int().min(0).max(BOTS_LIMITS.maxBots),
    place: z.enum(['none', 'gathered', 'spread']),
    /**
     * `gathered`: where the chosen character stands now; null = it is not in the world, the bots stay
     * where they are. The server puts the bots there itself (at the join and when the step changes).
     */
    anchor: z.object({ x: z.number(), z: z.number() }).nullable(),
  }),
]);
export type BotsPlan = z.output<typeof BotsPlanSchema>;

export const BotsSyncResponseSchema = z.object({
  /** False = another protocol or content: the plan is `off`, the service waits for its new image. */
  compatible: z.boolean(),
  pollMs: z.number().int().min(250).max(60_000),
  plan: BotsPlanSchema,
});
export type BotsSyncResponse = z.output<typeof BotsSyncResponseSchema>;

export const BotsSessionRequestSchema = z.strictObject({ slot: Slot });
export type BotsSessionRequest = z.output<typeof BotsSessionRequestSchema>;

/** The server creates the account and the character of a slot on its first request. */
export const BotsSessionResponseSchema = z.object({
  /** Good for the zone room only, never for the HTTP API. */
  accessToken: z.string().min(1),
  expiresInS: z.number().int().positive(),
  characterId: z.uuid(),
  name: z.string(),
  classId: z.string(),
});
export type BotsSessionResponse = z.output<typeof BotsSessionResponseSchema>;

/**
 * Errors as `{error: <name>}`: 400 `invalid_request`, 401 `unauthorized` (no hint why), 404 `not_found`,
 * 409 `not_wanted` (slot outside the plan), 429 `rate_limited`, 500 `server_error`, 503 `closed`
 * (maintenance).
 */
export const BOTS_API_ERRORS = {
  invalid_request: 400,
  unauthorized: 401,
  not_found: 404,
  not_wanted: 409,
  rate_limited: 429,
  server_error: 500,
  closed: 503,
} as const;
export type BotsApiError = keyof typeof BOTS_API_ERRORS;
export const BotsApiErrorBodySchema = z.object({ error: z.string() });
