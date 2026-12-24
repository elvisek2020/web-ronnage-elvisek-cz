/** CLI arguments of the bot runner (docs/milestones/M2.md §8.2). Pure; throws LoadtestArgsError. */
import { parseArgs } from 'node:util';
import { DEFAULT_MAIL_SINK_URL } from '@ronnage/mail-sink';
import { DEFAULT_MAX_DESYNC_M } from './steer';

export interface LoadtestOptions {
  bots: number;
  /** Run length in seconds, counted from the start of the first bot (ramp included). */
  durationS: number;
  /** Public entrypoint without a trailing slash (nginx :8080 or Vite :5173). */
  baseUrl: string;
  /** Delay between two bot starts (nginx allows 2 matchmakes per second and IP). */
  rampMs: number;
  /** Bots walk to random walkable targets at most this far away (metres). */
  wanderRadiusM: number;
  /** Content bundle with the zone's navigation grid (path as given; resolved by the CLI). */
  bundle: string;
  /** Account prefix: `<prefix>-NNN@loadtest.ronnage.test`. */
  prefix: string;
  /** Server metrics endpoint for the tick p99 (optional). */
  metricsUrl?: string;
  /** Fail when the tick p99 over the run exceeds this (needs metricsUrl). */
  maxTickP99Ms?: number;
  /** Fail unless the median visible player count is below the median total. */
  assertAoi: boolean;
  /** Bots attack the nearest visible mob now and then (M3). */
  attack: boolean;
  /**
   * M5: after each own kill the bot sends `loot_pickup_nearest` (at most 1/s, a few times per
   * kill). Needs `attack`.
   */
  loot: boolean;
  /**
   * M4.10 (ADR 0035): share of bots (0..1) that keep the server's automatic loot pickup on
   * (default 1); the others send `set_auto_loot {on: false}` after every `self`.
   */
  autoLootShare: number;
  /**
   * M4.5 (ADR 0016): share of bots (0..1) that run: `set_run {run: true}` after every `self` and
   * `run: true` in every `move_to`.
   */
  runShare: number;
  /**
   * M4.6 (ADR 0022): share of bots (0..1) that steer with `steer` (keyboard movement: random angle
   * held 1-4 s, pause 0.5-2 s, 200 ms heartbeats) instead of clicking `move_to`. Above 0 the
   * steering bots also check that their position never enters a blocked cell (wall assertion).
   */
  steerShare: number;
  /**
   * M4.6: simulated round trip (ms) of the steering traffic of steering bots: `steer` goes out and
   * `steer_ack`/`run_state`/`move_rejected` are handled `lagMs / 2` later (like `?lag=` in the
   * browser client). 0 = no extra delay.
   */
  lagMs: number;
  /**
   * M4.6: the run fails when the p95 of the steering bots' prediction error (own `SteerPredictor`
   * against `steer_ack`) reaches this many metres.
   */
  maxDesyncM: number;
  /**
   * M4.7: `chat say` messages per bot and minute (0 = bots stay silent). Jittered ±30 %; values up
   * to `CHAT_ASSERT_MAX_PER_MINUTE` must never be refused by the server (new characters may send
   * about 15 per minute), so any `chat_rejected` fails such a run.
   */
  chatPerMinute: number;
  /**
   * M7 (ADR 0031): share of bots (0..1) that use their class's first known damage skill on their
   * auto-attack target whenever their `cooldowns` say ready. Needs `--attack`.
   */
  skillShare: number;
  /**
   * M6 (ADR 0050): share of bots (0..1) that talk to the nearest trader about once a minute and sell,
   * buy or take something back. Steering bots never trade.
   */
  shopShare: number;
  /** M6.1 (ADR 0051): share of clicking bots that visit a quest giver about once a minute. */
  questShare: number;
  /**
   * M6.2 (docs/milestones/M6.2.md §13.3): clicking bots are assigned round-robin to the ten
   * regions and first run the road waypoints there (`world-routes.ts`), then wander as usual.
   */
  spread: boolean;
  /**
   * M4.15 (ADR 0048): clicking bots walk to random waystones and areas anywhere in the zone (long
   * walks). Any `busy`, `too_far`, `detour` or `unreachable` answer, a leg the server could not plan
   * in time and a stop before the destination fail the run.
   */
  far: boolean;
  /**
   * M6.3: clicking bots travel by waystone to this stone (id, e.g. `kotvin`) and crowd around it; the run
   * fails when a bot never gets there.
   */
  gather?: string;
  /**
   * Dev mail sink (M4.1): bots of an unverified account read the verification link there when the
   * server requires verification (ADR 0011 §9).
   */
  mailSinkUrl: string;
  /** Print the summary as JSON instead of text. */
  json: boolean;
  help: boolean;
}

export const LOADTEST_DEFAULTS = {
  bots: 50,
  durationS: 120,
  baseUrl: 'http://127.0.0.1:8080',
  rampMs: 600,
  wanderRadiusM: 60,
  bundle: 'content/dist/content.bundle.json',
  prefix: 'bot',
  mailSinkUrl: DEFAULT_MAIL_SINK_URL,
  runShare: 0.5,
  steerShare: 0,
  lagMs: 0,
  maxDesyncM: DEFAULT_MAX_DESYNC_M,
  chatPerMinute: 0,
  skillShare: 0,
  shopShare: 0,
  questShare: 0,
  autoLootShare: 1,
} as const;

/** Env fallback of `--mail-sink-url` (see tools/loadtest/.env.example). */
export const LOADTEST_MAIL_SINK_URL_ENV = 'RONNAGE_LOADTEST_MAIL_SINK_URL';

export const LOADTEST_LIMITS = {
  maxBots: 999,
  maxDurationS: 24 * 3600,
  maxRampMs: 60_000,
  maxWanderRadiusM: 1024,
  maxLagMs: 1000,
  /** `--chat`: one message per second at most (the server's rate for established characters). */
  maxChatPerMinute: 60,
} as const;

/** Lower-case letters, digits and dashes; becomes the local part of the bot e-mails. */
const PREFIX_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;

export const USAGE = `Usage: pnpm loadtest [-- options]
  --bots <n>              number of bots, 1-${LOADTEST_LIMITS.maxBots} (default ${LOADTEST_DEFAULTS.bots})
  --duration <s>          run length in seconds incl. the ramp (default ${LOADTEST_DEFAULTS.durationS})
  --base-url <url>        public entrypoint (default ${LOADTEST_DEFAULTS.baseUrl}; pnpm dev: http://127.0.0.1:5173)
  --ramp-ms <ms>          delay between bot starts (default ${LOADTEST_DEFAULTS.rampMs}; nginx allows 2 joins/s)
  --wander-radius <m>     max distance of a random walk target (default ${LOADTEST_DEFAULTS.wanderRadiusM})
  --bundle <path>         content bundle with the nav grid (default ${LOADTEST_DEFAULTS.bundle})
  --prefix <name>         account prefix, <prefix>-NNN@loadtest.ronnage.test (default ${LOADTEST_DEFAULTS.prefix})
  --metrics-url <url>     server /metrics (e.g. http://127.0.0.1:9464/metrics under pnpm dev) for the tick p99
  --max-tick-p99-ms <n>   fail when the tick p99 exceeds n ms (needs --metrics-url)
  --assert-aoi            fail unless bots see fewer players than are in the zone (median) and
                          every path speed is walk or run (M4.5) and no steering step is faster
                          than the bot's speed (M4.6)
  --attack                bots also attack the nearest visible mob now and then (M3; default off)
  --loot                  after each kill the bot picks up nearby drops (loot_pickup_nearest, 1/s at
                          most; M5, needs --attack); inventory revision gaps and failed pickups fail the run
  --auto-loot <share>     share of bots that keep the automatic loot pickup on, 0-1 (M4.10; default
                          ${LOADTEST_DEFAULTS.autoLootShare}); the others send set_auto_loot {on: false} after every self
  --run <share>           share of bots that run, 0-1 (M4.5; default ${LOADTEST_DEFAULTS.runShare})
  --steer <share>         share of bots that steer with the keyboard protocol instead of clicking,
                          0-1 (M4.6; default ${LOADTEST_DEFAULTS.steerShare}); fails on positions inside walls
                          and when the p95 of the bots' prediction error reaches --max-desync-m
  --lag <ms>              simulated round trip of the steering traffic, 0-${LOADTEST_LIMITS.maxLagMs} (M4.6; default ${LOADTEST_DEFAULTS.lagMs})
  --max-desync-m <m>      prediction error limit (p95) of steering bots (M4.6; default ${LOADTEST_DEFAULTS.maxDesyncM})
  --chat <per-minute>     each bot says something in Okolí this often, 0-${LOADTEST_LIMITS.maxChatPerMinute} (M4.7; default ${LOADTEST_DEFAULTS.chatPerMinute});
                          up to 6 per minute any chat_rejected fails the run
  --skills <share>        share of bots that use their first damage skill on their target when ready,
                          0-1 (M7; default ${LOADTEST_DEFAULTS.skillShare}; needs --attack)
  --shop <share>          share of clicking bots that trade with the nearest trader about once a minute,
                          0-1 (M6; default ${LOADTEST_DEFAULTS.shopShare}); failed or unanswered trades fail the run
  --quests <share>        share of clicking bots that take and hand in quests about once a minute,
                          0-1 (M6.1; default ${LOADTEST_DEFAULTS.questShare}); with --attack their kills count
  --spread                clicking bots first run the roads to one of the twelve regions
                          (round-robin), then wander there (M6.2; default off)
  --far                   clicking bots walk to random waystones and areas of the whole zone (M4.15;
                          default off); refused clicks and stops on the way fail the run
  --gather <waystone>     clicking bots travel to this waystone (e.g. kotvin) and wander within 45 m of it
                          (M6.3); not with --spread or --far; a bot that never arrives fails the run
  --mail-sink-url <url>   dev mail sink with the verification e-mails (M4.1; default ${LOADTEST_DEFAULTS.mailSinkUrl})
  --json                  print the summary as JSON
  --help                  show this help
Env: RONNAGE_LOADTEST_PASSWORD (password of the bot accounts; default in tools/loadtest/.env.example),
     ${LOADTEST_MAIL_SINK_URL_ENV} (default of --mail-sink-url).
Exit codes: 0 = all bots joined, no errors and the assertions hold, 1 = failure, 2 = bad arguments.`;

export class LoadtestArgsError extends Error {
  override name = 'LoadtestArgsError';
}

function integer(name: string, raw: string, min: number, max: number): number {
  const value = Number(raw);
  if (raw.trim() === '' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new LoadtestArgsError(`--${name} must be an integer in ${min}-${max}, got "${raw}"`);
  }
  return value;
}

function positiveNumber(name: string, raw: string, max: number): number {
  const value = Number(raw);
  if (raw.trim() === '' || !Number.isFinite(value) || value <= 0 || value > max) {
    throw new LoadtestArgsError(`--${name} must be a number in (0, ${max}], got "${raw}"`);
  }
  return value;
}

function share(name: string, raw: string): number {
  const value = Number(raw);
  if (raw.trim() === '' || !Number.isFinite(value) || value < 0 || value > 1) {
    throw new LoadtestArgsError(`--${name} must be a number in 0-1, got "${raw}"`);
  }
  return value;
}

function nonNegativeNumber(name: string, raw: string, max: number): number {
  const value = Number(raw);
  if (raw.trim() === '' || !Number.isFinite(value) || value < 0 || value > max) {
    throw new LoadtestArgsError(`--${name} must be a number in 0-${max}, got "${raw}"`);
  }
  return value;
}

function httpUrl(name: string, raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new LoadtestArgsError(`--${name} must be a URL, got "${raw}"`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new LoadtestArgsError(`--${name} must be an http(s) URL, got "${raw}"`);
  }
  return raw;
}

/**
 * Parses CLI arguments (a leading `--` from `pnpm loadtest -- …` is ignored). `env` supplies
 * fallbacks for options that also have an env variable (`RONNAGE_LOADTEST_MAIL_SINK_URL`).
 */
export function parseLoadtestArgs(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>> = {},
): LoadtestOptions {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv.filter((arg, i) => !(i === 0 && arg === '--')),
      strict: true,
      allowPositionals: false,
      options: {
        bots: { type: 'string', default: String(LOADTEST_DEFAULTS.bots) },
        duration: { type: 'string', default: String(LOADTEST_DEFAULTS.durationS) },
        'base-url': { type: 'string', default: LOADTEST_DEFAULTS.baseUrl },
        'ramp-ms': { type: 'string', default: String(LOADTEST_DEFAULTS.rampMs) },
        'wander-radius': { type: 'string', default: String(LOADTEST_DEFAULTS.wanderRadiusM) },
        bundle: { type: 'string', default: LOADTEST_DEFAULTS.bundle },
        prefix: { type: 'string', default: LOADTEST_DEFAULTS.prefix },
        'metrics-url': { type: 'string' },
        'max-tick-p99-ms': { type: 'string' },
        'assert-aoi': { type: 'boolean', default: false },
        attack: { type: 'boolean', default: false },
        loot: { type: 'boolean', default: false },
        'auto-loot': { type: 'string', default: String(LOADTEST_DEFAULTS.autoLootShare) },
        run: { type: 'string', default: String(LOADTEST_DEFAULTS.runShare) },
        steer: { type: 'string', default: String(LOADTEST_DEFAULTS.steerShare) },
        lag: { type: 'string', default: String(LOADTEST_DEFAULTS.lagMs) },
        'max-desync-m': { type: 'string', default: String(LOADTEST_DEFAULTS.maxDesyncM) },
        chat: { type: 'string', default: String(LOADTEST_DEFAULTS.chatPerMinute) },
        skills: { type: 'string', default: String(LOADTEST_DEFAULTS.skillShare) },
        shop: { type: 'string', default: String(LOADTEST_DEFAULTS.shopShare) },
        quests: { type: 'string', default: String(LOADTEST_DEFAULTS.questShare) },
        spread: { type: 'boolean', default: false },
        far: { type: 'boolean', default: false },
        gather: { type: 'string' },
        'mail-sink-url': { type: 'string' },
        json: { type: 'boolean', default: false },
        help: { type: 'boolean', default: false },
      },
    }));
  } catch (error) {
    throw new LoadtestArgsError(error instanceof Error ? error.message : String(error));
  }

  const bots = integer('bots', values.bots, 1, LOADTEST_LIMITS.maxBots);
  const durationS = integer('duration', values.duration, 1, LOADTEST_LIMITS.maxDurationS);
  const rampMs = integer('ramp-ms', values['ramp-ms'], 0, LOADTEST_LIMITS.maxRampMs);
  if ((bots - 1) * rampMs >= durationS * 1000) {
    throw new LoadtestArgsError(
      `--duration ${durationS} s ends before the last bot starts (${bots} bots every ${rampMs} ms)`,
    );
  }
  if (!PREFIX_PATTERN.test(values.prefix)) {
    throw new LoadtestArgsError(
      `--prefix must be 1-32 lower-case letters, digits or inner dashes, got "${values.prefix}"`,
    );
  }
  const metricsUrl =
    values['metrics-url'] === undefined ? undefined : httpUrl('metrics-url', values['metrics-url']);
  const maxTickP99Ms =
    values['max-tick-p99-ms'] === undefined
      ? undefined
      : positiveNumber('max-tick-p99-ms', values['max-tick-p99-ms'], 60_000);
  if (maxTickP99Ms !== undefined && metricsUrl === undefined) {
    throw new LoadtestArgsError('--max-tick-p99-ms needs --metrics-url');
  }
  if (values.bundle.trim() === '') throw new LoadtestArgsError('--bundle must not be empty');
  if (values.loot && !values.attack) {
    throw new LoadtestArgsError('--loot needs --attack (bots only loot their own kills)');
  }
  const envSink = env[LOADTEST_MAIL_SINK_URL_ENV]?.trim();
  const mailSinkUrl = httpUrl(
    'mail-sink-url',
    values['mail-sink-url'] ?? (envSink ? envSink : LOADTEST_DEFAULTS.mailSinkUrl),
  ).replace(/\/+$/, '');

  const skillShare = share('skills', values.skills);
  if (skillShare > 0 && !values.attack) {
    throw new LoadtestArgsError('--skills needs --attack (skills are used on the attack target)');
  }

  const { gather } = values;
  if (gather !== undefined) {
    if (!/^[a-z][a-z0-9_]*$/.test(gather)) {
      throw new LoadtestArgsError(`--gather must be a waystone id, got "${gather}"`);
    }
    if (values.spread || values.far) {
      throw new LoadtestArgsError('--gather does not go with --spread or --far');
    }
  }

  const options: LoadtestOptions = {
    bots,
    durationS,
    baseUrl: httpUrl('base-url', values['base-url']).replace(/\/+$/, ''),
    rampMs,
    wanderRadiusM: positiveNumber(
      'wander-radius',
      values['wander-radius'],
      LOADTEST_LIMITS.maxWanderRadiusM,
    ),
    bundle: values.bundle,
    prefix: values.prefix,
    assertAoi: values['assert-aoi'],
    attack: values.attack,
    loot: values.loot,
    autoLootShare: share('auto-loot', values['auto-loot']),
    runShare: share('run', values.run),
    steerShare: share('steer', values.steer),
    lagMs: integer('lag', values.lag, 0, LOADTEST_LIMITS.maxLagMs),
    maxDesyncM: positiveNumber('max-desync-m', values['max-desync-m'], 100),
    chatPerMinute: nonNegativeNumber('chat', values.chat, LOADTEST_LIMITS.maxChatPerMinute),
    skillShare,
    shopShare: share('shop', values.shop),
    questShare: share('quests', values.quests),
    spread: values.spread,
    far: values.far,
    mailSinkUrl,
    json: values.json,
    help: values.help,
  };
  if (gather !== undefined) options.gather = gather;
  if (metricsUrl !== undefined) options.metricsUrl = metricsUrl;
  if (maxTickP99Ms !== undefined) options.maxTickP99Ms = maxTickP99Ms;
  return options;
}
