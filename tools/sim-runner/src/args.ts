import { parseArgs } from 'node:util';
import { SCENARIOS, WALKER_DEFAULTS, type ScenarioName } from './scenario';
import { STEER_DEFAULTS } from './steer-scenario';

export interface CliOptions {
  ticks: number;
  seed: number;
  tickMs: number;
  bundle: string;
  scenario: ScenarioName;
  walkers: number;
  /** M4.6: scenario `steer` fails when the desync p95 reaches this (metres). */
  maxDesyncM: number;
  help: boolean;
}

/** Upper bound of --walkers (a sanity limit, not a capacity claim). */
export const MAX_WALKERS = 10_000;

export const USAGE = `Usage: pnpm sim:run [-- options]
  --ticks <n>      ticks to simulate (default 1000)
  --seed <n>       RNG seed, integer (default 42)
  --tick-ms <n>    tick length in ms, integer (default 100 = 10 Hz)
  --hz <n>         tick rate like the server's TICK_RATE_HZ, integer 1-1000 (tick length 1000/n ms);
                   use instead of --tick-ms
  --bundle <path>  content bundle (default content/dist/content.bundle.json; run pnpm content:build)
  --scenario <s>   idle | walkers | combat | steer (default walkers): walkers spawns players that
                   keep walking to random walkable targets (movement + AOI on the zone map);
                   combat makes every 2nd walker fight the nearest mob (attack every 2 s, respawn
                   when dead); steer (M4.6) makes the walkers steer with movement.steer (random
                   angles, pauses, heartbeats, expiry, every 2nd runs) through a simulated
                   network of ${STEER_DEFAULTS.latency.baseMs} ms + 0-${STEER_DEFAULTS.latency.jitterMs} ms each way and measures the client
                   prediction desync (SteerPredictor vs steer_ack). Every scenario populates the
                   zone with its mobs (spawn.populate).
  --walkers <n>    number of walkers, integer 0-${MAX_WALKERS} (default ${WALKER_DEFAULTS.walkers})
  --max-desync-m <m>
                   scenario steer: fail when the desync p95 is >= m metres (default ${STEER_DEFAULTS.maxDesyncM})
  --help           show this help

Exit 1 on an invariant violation, a sim error, a failed walker spawn, a failed spawn.populate,
when fewer than half of the walkers' moves (steer: new steering intents) were accepted (answers
"not_implemented" of a skeleton do not count) or, in scenario steer, when no ack was comparable or
the desync p95 reached --max-desync-m.`;

export class CliArgsError extends Error {
  override name = 'CliArgsError';
}

function integer(name: string, raw: string, min: number, max = Number.MAX_SAFE_INTEGER): number {
  const value = Number(raw);
  if (raw.trim() === '' || !Number.isSafeInteger(value) || value < min || value > max) {
    const range = max === Number.MAX_SAFE_INTEGER ? `>= ${min}` : `in ${min}-${max}`;
    throw new CliArgsError(`--${name} must be an integer ${range}, got "${raw}"`);
  }
  return value;
}

function positiveNumber(name: string, raw: string): number {
  const value = Number(raw);
  if (raw.trim() === '' || !Number.isFinite(value) || value <= 0) {
    throw new CliArgsError(`--${name} must be a number > 0, got "${raw}"`);
  }
  return value;
}

const DEFAULT_TICK_MS = 100;
const MAX_HZ = 1000;

function tickLength(tickMs: string | undefined, hz: string | undefined): number {
  if (tickMs !== undefined && hz !== undefined) {
    throw new CliArgsError('use either --tick-ms or --hz, not both');
  }
  if (hz !== undefined) return 1000 / integer('hz', hz, 1, MAX_HZ);
  if (tickMs !== undefined) return integer('tick-ms', tickMs, 1);
  return DEFAULT_TICK_MS;
}

/** Parses CLI arguments; throws CliArgsError with a readable message. */
export function parseCliArgs(argv: readonly string[], defaultBundle: string): CliOptions {
  let values;
  try {
    ({ values } = parseArgs({
      args: [...argv],
      strict: true,
      allowPositionals: false,
      options: {
        ticks: { type: 'string', default: '1000' },
        seed: { type: 'string', default: '42' },
        'tick-ms': { type: 'string' },
        hz: { type: 'string' },
        bundle: { type: 'string', default: defaultBundle },
        scenario: { type: 'string', default: 'walkers' },
        walkers: { type: 'string', default: String(WALKER_DEFAULTS.walkers) },
        'max-desync-m': { type: 'string', default: String(STEER_DEFAULTS.maxDesyncM) },
        help: { type: 'boolean', default: false },
      },
    }));
  } catch (error) {
    throw new CliArgsError(error instanceof Error ? error.message : String(error));
  }
  return {
    ticks: integer('ticks', values.ticks, 1),
    seed: integer('seed', values.seed, Number.MIN_SAFE_INTEGER),
    tickMs: tickLength(values['tick-ms'], values.hz),
    bundle: values.bundle,
    scenario: scenarioName(values.scenario),
    walkers: integer('walkers', values.walkers, 0, MAX_WALKERS),
    maxDesyncM: positiveNumber('max-desync-m', values['max-desync-m']),
    help: values.help,
  };
}

function scenarioName(raw: string): ScenarioName {
  const name = SCENARIOS.find((s) => s === raw);
  if (name === undefined) {
    throw new CliArgsError(`--scenario must be one of ${SCENARIOS.join(', ')}, got "${raw}"`);
  }
  return name;
}
