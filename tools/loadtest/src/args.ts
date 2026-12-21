/** CLI arguments of the bot runner (docs/milestones/M2.md §8.2). Pure; throws LoadtestArgsError. */
import { parseArgs } from 'node:util';
import { DEFAULT_MAIL_SINK_URL } from '@ronnage/mail-sink';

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
} as const;

/** Env fallback of `--mail-sink-url` (see tools/loadtest/.env.example). */
export const LOADTEST_MAIL_SINK_URL_ENV = 'RONNAGE_LOADTEST_MAIL_SINK_URL';

export const LOADTEST_LIMITS = {
  maxBots: 999,
  maxDurationS: 24 * 3600,
  maxRampMs: 60_000,
  maxWanderRadiusM: 1024,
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
  --assert-aoi            fail unless bots see fewer players than are in the zone (median)
  --attack                bots also attack the nearest visible mob now and then (M3; default off)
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
  const envSink = env[LOADTEST_MAIL_SINK_URL_ENV]?.trim();
  const mailSinkUrl = httpUrl(
    'mail-sink-url',
    values['mail-sink-url'] ?? (envSink ? envSink : LOADTEST_DEFAULTS.mailSinkUrl),
  ).replace(/\/+$/, '');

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
    mailSinkUrl,
    json: values.json,
    help: values.help,
  };
  if (metricsUrl !== undefined) options.metricsUrl = metricsUrl;
  if (maxTickP99Ms !== undefined) options.maxTickP99Ms = maxTickP99Ms;
  return options;
}
