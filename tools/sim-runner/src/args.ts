import { parseArgs } from 'node:util';

export interface CliOptions {
  ticks: number;
  seed: number;
  tickMs: number;
  bundle: string;
  help: boolean;
}

export const USAGE = `Usage: pnpm sim:run [-- options]
  --ticks <n>      ticks to simulate (default 1000)
  --seed <n>       RNG seed, integer (default 42)
  --tick-ms <n>    tick length in ms, integer (default 100 = 10 Hz)
  --hz <n>         tick rate like the server's TICK_RATE_HZ, integer 1-1000 (tick length 1000/n ms);
                   use instead of --tick-ms
  --bundle <path>  content bundle (default content/dist/content.bundle.json; run pnpm content:build)
  --help           show this help`;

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
    help: values.help,
  };
}
