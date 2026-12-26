/**
 * M4.19 (protocol v11, ADDITIVE – no bump; docs/milestones/M4.19.md §4, ADR 0064): bots of the server
 * („Pocestní“) in „Správa hry“: the commands of the tab „Boti“ and what the server answers. Reading
 * (`bots_watch`, `bots_reports`) is for gm and admin, every change for the admin only.
 *
 * Two independent wishes, both decided and kept by the server (table `bot_control`, `bot_load_run`):
 * - life („Oživení“): stands until somebody changes it, also over a restart of the server;
 * - load test („Zátěžový test“): one run with a mandatory end that covers the life while it lasts.
 *
 * Variants, reject reasons and success keys are spread into the GM lists of chat.ts; the S->C messages are
 * merged at the END of `ServerMessages`. This file imports nothing from chat.ts.
 *
 * FINAL CONTRACT (designer). Shapes are frozen; changes go through the integrator.
 */
import { z } from 'zod';

export const BOTS_LIMITS = {
  /** Hard cap of bots, enforced by the server (joins, sessions, database check), not by the service. */
  maxBots: 50,
  /** Bounds of a load test in minutes; the panel offers `defaultLoadMinutes`. */
  minLoadMinutes: 5,
  maxLoadMinutes: 60,
  defaultLoadMinutes: 15,
  /** Fewest bots of a load test (the first step uses half of them). */
  minLoadBots: 2,
  /** Longest automatic end of the life in minutes (30 days); null = without an end. */
  maxLifeMinutes: 30 * 24 * 60,
  /** Most regions chosen for the life. */
  maxRegions: 32,
  /** Stored reports of load tests (older ones are deleted) and how many `gm_bots_reports` carries: the last one. */
  keptReports: 10,
  sentReports: 1,
} as const;

/** How often watching staff gets `gm_bots`. */
export const BOTS_STATUS_INTERVAL_MS = 2000;

const RegionId = z
  .string()
  .max(32)
  .regex(/^[a-z][a-z0-9_]*$/, 'must be an area id');

/** Whole hours of the day in the time zone of content/bots.yaml; `from` 22 and `to` 6 = over midnight. */
export const BotsHoursSchema = z
  .strictObject({
    from: z.number().int().min(0).max(23),
    /** Exclusive, 24 = midnight. */
    to: z.number().int().min(1).max(24),
  })
  .refine((hours) => hours.from !== hours.to, { error: 'from and to must differ' });
export type BotsHours = z.output<typeof BotsHoursSchema>;

/**
 * - `bots_watch {on}` (gm, admin): `gm_bots` now and then every `BOTS_STATUS_INTERVAL_MS` until `on:
 *   false`, a new connection or the loss of the role. Quiet, audited like `who`.
 * - `bots_reports {}` (gm, admin): the stored load tests → `gm_bots_reports`. Quiet.
 * - `bots_life {on, count, hours, regions, minutes}` (admin): the whole wish at once. `count` = the most
 *   characters in the game, people and bots together (before 20261226 the number of bots): the bots fill what
 *   the people leave. `hours` null = all day, `regions` empty = wherever the level of the bot fits, `minutes`
 *   null = no automatic end.
 * - `bots_load_start {count, minutes}` (admin): the stepped load test around the OWN character.
 * - `bots_stop {what}` (admin): ends the load test, the life, or both; the bots leave at once.
 * - `bots_reset {}` (admin): every bot leaves and starts again as a new character of the first level. Answers
 *   when it is done (at most a few seconds).
 */
export const BOTS_GM_COMMAND_SCHEMAS = [
  z.strictObject({ cmd: z.literal('bots_watch'), on: z.boolean() }),
  z.strictObject({ cmd: z.literal('bots_reports') }),
  z.strictObject({
    cmd: z.literal('bots_life'),
    on: z.boolean(),
    count: z.number().int().min(0).max(BOTS_LIMITS.maxBots),
    hours: BotsHoursSchema.nullable(),
    regions: z.array(RegionId).max(BOTS_LIMITS.maxRegions),
    minutes: z.number().int().min(1).max(BOTS_LIMITS.maxLifeMinutes).nullable(),
  }),
  z.strictObject({
    cmd: z.literal('bots_load_start'),
    count: z.number().int().min(BOTS_LIMITS.minLoadBots).max(BOTS_LIMITS.maxBots),
    minutes: z.number().int().min(BOTS_LIMITS.minLoadMinutes).max(BOTS_LIMITS.maxLoadMinutes),
  }),
  z.strictObject({ cmd: z.literal('bots_stop'), what: z.enum(['life', 'load', 'all']) }),
  z.strictObject({ cmd: z.literal('bots_reset') }),
] as const;

export const BOTS_GM_COMMAND_NAMES = [
  'bots_watch',
  'bots_reports',
  'bots_life',
  'bots_load_start',
  'bots_stop',
  'bots_reset',
] as const;
export type BotsGmCommandName = (typeof BOTS_GM_COMMAND_NAMES)[number];

/** One validated `bots_*` command. */
export type BotsGmCommand = z.output<(typeof BOTS_GM_COMMAND_SCHEMAS)[number]>;

export function isBotsGmCommand<T extends { cmd: string }>(
  payload: T,
): payload is Extract<T, { cmd: BotsGmCommandName }> {
  return (BOTS_GM_COMMAND_NAMES as readonly string[]).includes(payload.cmd);
}

/** Commands a `gm` gets `admin_only` for (audited). */
export const BOTS_ADMIN_ONLY_COMMANDS: readonly BotsGmCommandName[] = [
  'bots_life',
  'bots_load_start',
  'bots_stop',
  'bots_reset',
];

/** Read-only commands the chat does not echo (`isQuietCommand` of the panel uses it). */
export const BOTS_QUIET_GM_COMMANDS: readonly BotsGmCommandName[] = ['bots_watch', 'bots_reports'];

/**
 * - `bots_disabled`        – the server runs without `BOTS_SERVICE_TOKEN` (changes only: `bots_watch`
 *                            succeeds and says `enabled: false`);
 * - `bots_service_offline` – a load test needs the service, and it has not called for a while (the life
 *                            may be set without it: the wish waits);
 * - `bots_load_running`    – a load test runs already;
 * - `bots_not_running`     – nothing to stop;
 * - `bots_unknown_region`  – not a region of this zone (`params.name`);
 * - `bots_no_anchor`       – the own character is not in the world;
 * - `bots_reset_running`   – the bots are just starting again;
 * - `bots_reset_busy`      – somebody did not leave the world in time, nothing was changed.
 */
export const BOTS_GM_REJECT_REASONS = {
  bots_disabled: { i18nKey: 'ui.gm.result.bots_disabled' },
  bots_service_offline: { i18nKey: 'ui.gm.result.bots_service_offline' },
  bots_load_running: { i18nKey: 'ui.gm.result.bots_load_running' },
  bots_not_running: { i18nKey: 'ui.gm.result.bots_not_running' },
  bots_unknown_region: { i18nKey: 'ui.gm.result.bots_unknown_region' },
  bots_no_anchor: { i18nKey: 'ui.gm.result.bots_no_anchor' },
  bots_reset_running: { i18nKey: 'ui.gm.result.bots_reset_running' },
  bots_reset_busy: { i18nKey: 'ui.gm.result.bots_reset_busy' },
} as const satisfies Record<string, { i18nKey: string }>;
export type BotsGmRejectReason = keyof typeof BOTS_GM_REJECT_REASONS;

/** Params: `bots_life {count}` (0 = switched off), `bots_load_start {count, minutes}`, `bots_reports`, `bots_reset {count}`. */
export const BOTS_GM_SUCCESS_KEYS = {
  bots_watch: 'ui.gm.result.bots_watch',
  bots_reports: 'ui.gm.result.bots_reports',
  bots_life: 'ui.gm.result.bots_life',
  bots_load_start: 'ui.gm.result.bots_load_started',
  bots_stop: 'ui.gm.result.bots_stopped',
  bots_reset: 'ui.gm.result.bots_reset',
} as const satisfies Record<BotsGmCommandName, string>;

// --- S->C ------------------------------------------------------------------------------------

/**
 * - `none`     – no service has called since the start of the server;
 * - `ok`       – the last call is fresh;
 * - `silent`   – it called before, but not lately;
 * - `outdated` – it was built from another version (protocol or content): its bots could not join.
 */
export const BOTS_SERVICE_STATES = ['none', 'ok', 'silent', 'outdated'] as const;
export type BotsServiceState = (typeof BOTS_SERVICE_STATES)[number];

/** A region the life can be limited to (area of the zone, kind `wild`). */
export interface GmBotsRegion {
  id: string;
  nameKey: string;
  minLevel: number;
  maxLevel: number;
}

/** Where the bots of a load step are. */
export const BOTS_LOAD_PLACES = ['none', 'gathered', 'spread'] as const;
export type BotsLoadPlace = (typeof BOTS_LOAD_PLACES)[number];

/** The running load test. Times are durations: the clock of the browser does not matter. */
export interface GmBotsLoad {
  /** Character the bots gather around. */
  anchor: string;
  /** Index into `steps`. */
  step: number;
  steps: { place: BotsLoadPlace; count: number }[];
  stepRemainingMs: number;
  remainingMs: number;
}

/** The bots of the life come and go one by one: which way, and about how long until everybody is there or gone. */
export interface GmBotsMoving {
  to: 'in' | 'out';
  etaMs: number;
}

/** S->C `gm_bots` (watching staff only). */
export interface GmBotsMessage {
  /** False = no `BOTS_SERVICE_TOKEN`: the panel shows how to switch the feature on. */
  enabled: boolean;
  service: {
    state: BotsServiceState;
    /** Since its last call; null = never called. */
    lastContactMs: number | null;
    /** Its version (`RRRRMMDD.HHMM`); null = never called. */
    version: string | null;
  };
  /** The standing wish, also while a load test covers it. */
  life: {
    on: boolean;
    /** The most characters in the game, people and bots together. */
    count: number;
    hours: BotsHours | null;
    regions: string[];
    /** Until the automatic end; null = none. */
    remainingMs: number | null;
    /** False = switched on, but outside its hours now. */
    awake: boolean;
  };
  load: GmBotsLoad | null;
  /** Bots that should be in the game now, those that are, and those on the way (reported by the service). */
  wanted: number;
  online: number;
  joining: number;
  /** People in the zone now. */
  people?: number;
  /** Places the life keeps for people who left a moment ago: a bot gets one only after a calm while. */
  kept?: number;
  /** The bots are just starting again (`bots_reset`). */
  resetting?: boolean;
  /** Null = nobody has to come or go, a load test runs, or the service is away. */
  moving: GmBotsMoving | null;
  /** Failed joins and lost connections of the last 10 minutes by reason, most frequent first (≤ 5). */
  errors: { reason: string; count: number }[];
  regions: GmBotsRegion[];
}

/**
 * How a load test ended: `finished` all steps; `stopped` by staff; `guard` the server was in trouble;
 * `service_lost` the service stopped calling; `anchor_left` the character left the world; `closed`
 * maintenance or shutdown; `restart` the server died in the middle (closed by the next start).
 */
export const BOTS_LOAD_OUTCOMES = [
  'finished',
  'stopped',
  'guard',
  'service_lost',
  'anchor_left',
  'closed',
  'restart',
] as const;
export type BotsLoadOutcome = (typeof BOTS_LOAD_OUTCOMES)[number];

/** Measurement of one step, without its first seconds (`load.settle_s`: joining and walking there). */
export const BotsLoadStepSchema = z.object({
  place: z.enum(BOTS_LOAD_PLACES),
  /** Bots wanted and the most that were in the game. */
  count: z.number(),
  joined: z.number(),
  /** Real players in the zone (highest). */
  players: z.number(),
  /** Measured time. */
  seconds: z.number(),
  tickMeanMs: z.number(),
  tickP95Ms: z.number(),
  tickP99Ms: z.number(),
  tickMaxMs: z.number(),
  /** CPU of the server process, 100 = one core. */
  cpuPct: z.number(),
  /** Resident memory of the server process (highest). */
  rssMb: z.number(),
  /** Event loop delay. */
  loopP99Ms: z.number(),
  loopMaxMs: z.number(),
  /** Messages from clients per second. */
  msgsInPerS: z.number(),
  /** Failed joins and lost connections of bots. */
  errors: z.number(),
});
export type BotsLoadStep = z.output<typeof BotsLoadStepSchema>;

/** One stored load test. */
export interface GmBotsReport {
  id: string;
  /** Epoch ms. */
  startedAt: number;
  endedAt: number;
  /** `gm:<character name>`. */
  startedBy: string;
  outcome: BotsLoadOutcome;
  serverVersion: string;
  /** Time a tick may take (ms). */
  budgetMs: number;
  count: number;
  minutes: number;
  steps: BotsLoadStep[];
}

/** S->C `gm_bots_reports`: after `bots_reports` and, to watching staff, when a load test ended. */
export interface GmBotsReportsMessage {
  /** Newest first, at most `BOTS_LIMITS.sentReports`. */
  reports: GmBotsReport[];
}

/** S->C messages of M4.19, merged at the END of `ServerMessages`. */
export interface BotsServerMessages {
  gm_bots: GmBotsMessage;
  gm_bots_reports: GmBotsReportsMessage;
}
