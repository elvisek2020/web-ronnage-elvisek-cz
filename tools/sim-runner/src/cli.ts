/**
 * Usage: tsx src/cli.ts [--ticks 1000] [--seed 42] [--tick-ms 100 | --hz 10] [--bundle <path>]
 * Exit codes: 0 = no violations, 1 = invariant violation (or sim error), 2 = bad input.
 */
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseContentBundle } from '@ronnage/content-schema';
import { GAME_MODULES } from '@ronnage/sim';
import { CliArgsError, parseCliArgs, USAGE } from './args';
import { DEFAULT_INVARIANTS, runSimulation } from './index';

const repoRoot = resolve(import.meta.dirname, '../../..');

async function main(): Promise<number> {
  let options;
  try {
    // `pnpm sim:run -- --ticks 5` forwards a literal "--"; drop it.
    const argv = process.argv.slice(2).filter((arg, i) => !(i === 0 && arg === '--'));
    options = parseCliArgs(argv, resolve(repoRoot, 'content/dist/content.bundle.json'));
  } catch (error) {
    if (!(error instanceof CliArgsError)) throw error;
    console.error(`sim-runner: ${error.message}\n${USAGE}`);
    return 2;
  }
  if (options.help) {
    console.log(USAGE);
    return 0;
  }

  let content;
  try {
    content = parseContentBundle(JSON.parse(await readFile(options.bundle, 'utf8')));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(
      `sim-runner: cannot load content bundle ${options.bundle} (run pnpm content:build first)\n${reason}`,
    );
    return 2;
  }

  const result = runSimulation({
    ticks: options.ticks,
    seed: options.seed,
    tickMs: options.tickMs,
    content,
    modules: GAME_MODULES,
    invariants: DEFAULT_INVARIANTS,
  });

  for (const v of result.violations) console.error(`tick ${v.tick} [${v.invariant}] ${v.message}`);
  const summary =
    `sim-runner: seed ${options.seed}, ${result.ticks}/${options.ticks} ticks, ` +
    `${GAME_MODULES.length} modules, ${result.eventCount} events, digest ${result.digest}, ` +
    `${result.violations.length} violations`;
  if (result.violations.length > 0) {
    console.error(summary);
    return 1;
  }
  console.log(summary);
  return 0;
}

process.exitCode = await main();
