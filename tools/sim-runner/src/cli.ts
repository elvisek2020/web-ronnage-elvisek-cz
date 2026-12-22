/**
 * Usage: tsx src/cli.ts [--ticks 1000] [--seed 42] [--tick-ms 100 | --hz 10] [--bundle <path>]
 *                       [--scenario idle|walkers|combat|steer|loot|skills|invasion] [--walkers 50]
 *                       [--max-desync-m 0.5]
 * Exit codes: 0 = no violations, 1 = invariant violation, sim error, failed walker spawn, failed
 * spawn.populate, fewer than half of the walkers' moves accepted or (steer) desync p95 at or above
 * the limit, (skills) skill uses issued but none accepted, (invasion) no success or failed reward,
 * ledger or leaver checks, 2 = bad input.
 */
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseContentBundle } from '@ronnage/content-schema';
import { GAME_MODULES } from '@ronnage/sim';
import { CliArgsError, parseCliArgs, USAGE } from './args';
import { DEFAULT_INVARIANTS, runSimulation } from './index';
import { formatCombatStats } from './combat-scenario';
import { formatInvasionStats } from './invasion-scenario';
import { formatLootStats } from './loot-scenario';
import { ScenarioError } from './nav';
import { createScenario } from './create-scenario';
import { evaluateMoves, formatMoveStats, formatSitStats, type Scenario } from './scenario';
import { evaluateSkills, formatSkillStats } from './skills-scenario';
import { evaluateDesync, formatDesync, formatSteerStats } from './steer-scenario';
import { formatTickTimes, TickTimer } from './tick-timer';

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

  let scenario: Scenario;
  try {
    scenario = createScenario(options.scenario, {
      content,
      seed: options.seed,
      walkers: options.walkers,
    });
  } catch (error) {
    if (!(error instanceof ScenarioError)) throw error;
    console.error(`sim-runner: scenario ${options.scenario}: ${error.message}`);
    return 2;
  }

  // Wall-clock tick time (sim step incl. command dispatch; the scenario hooks are outside).
  const timer = new TickTimer();
  const result = runSimulation({
    ticks: options.ticks,
    seed: options.seed,
    tickMs: options.tickMs,
    content,
    modules: GAME_MODULES,
    invariants: [...DEFAULT_INVARIANTS, ...scenario.invariants],
    beforeTick: (sim, tick) => {
      scenario.beforeTick(sim, tick);
      timer.start(performance.now());
    },
    afterTick: (sim, report) => {
      timer.stop(performance.now());
      scenario.afterTick(sim, report);
    },
    ...(scenario.done ? { stopWhen: (sim) => scenario.done?.(sim) === true } : {}),
  });

  let failed = result.violations.length > 0;
  for (const v of result.violations) console.error(`tick ${v.tick} [${v.invariant}] ${v.message}`);

  const info = scenario.summary();
  if (info.populate !== undefined && info.populate !== 'ok') {
    console.error(`sim-runner: spawn.populate ${info.zoneId} failed: ${info.populate}`);
    failed = true;
  }
  if (
    (info.scenario === 'walkers' ||
      info.scenario === 'combat' ||
      info.scenario === 'loot' ||
      info.scenario === 'skills') &&
    info.moves
  ) {
    const failures = Object.entries(info.spawnFailures ?? {}).map(([r, n]) => `${r} ${n}`);
    console.log(
      `sim-runner: walkers in ${info.zoneId}: ${info.spawned}/${info.walkers} spawned` +
        (failures.length > 0 ? ` (failed: ${failures.join(', ')})` : '') +
        `, running ${info.running ?? 0}, ${formatMoveStats(info.moves)}` +
        (info.sits ? `, ${formatSitStats(info.sits)}` : ''),
    );
    if (failures.length > 0) failed = true;
    const verdict = evaluateMoves(info.moves);
    if (verdict.status === 'skipped') {
      console.warn(`sim-runner: move acceptance check skipped: ${verdict.reason}`);
    } else if (verdict.status === 'fail') {
      console.error(
        `sim-runner: only ${verdict.accepted}/${verdict.considered} moves accepted (< 50 %)`,
      );
      failed = true;
    }
  }

  if (info.combat)
    console.log(`sim-runner: combat in ${info.zoneId}: ${formatCombatStats(info.combat)}`);
  if (info.loot) console.log(`sim-runner: loot in ${info.zoneId}: ${formatLootStats(info.loot)}`);
  if (info.skills) {
    console.log(`sim-runner: skills in ${info.zoneId}: ${formatSkillStats(info.skills)}`);
    const verdict = evaluateSkills(info.skills);
    if (verdict.status === 'skipped') {
      console.warn(`sim-runner: skill acceptance check skipped: ${verdict.reason}`);
    } else if (verdict.status === 'fail') {
      console.error(`sim-runner: none of ${verdict.issued} skill uses was accepted`);
      failed = true;
    }
  }
  if (info.scenario === 'steer' && info.steer && info.desync) {
    const failures = Object.entries(info.spawnFailures ?? {}).map(([r, n]) => `${r} ${n}`);
    console.log(
      `sim-runner: steerers in ${info.zoneId}: ${info.spawned}/${info.walkers} spawned` +
        (failures.length > 0 ? ` (failed: ${failures.join(', ')})` : '') +
        `, running ${info.running ?? 0}, ${formatSteerStats(info.steer)}`,
    );
    if (failures.length > 0) failed = true;
    const verdict = evaluateMoves(info.steer.intents);
    if (verdict.status === 'skipped') {
      console.warn(`sim-runner: steer acceptance check skipped: ${verdict.reason}`);
    } else if (verdict.status === 'fail') {
      console.error(
        `sim-runner: only ${verdict.accepted}/${verdict.considered} steering intents accepted (< 50 %)`,
      );
      failed = true;
    }
    console.log(`sim-runner: ${formatDesync(info.desync, options.maxDesyncM)}`);
    const desync = evaluateDesync(info.desync, options.maxDesyncM);
    if (!desync.ok) {
      console.error(`sim-runner: ${desync.reason}`);
      failed = true;
    }
  }
  if (info.invasion) {
    console.log(`sim-runner: ${formatInvasionStats(info.invasion, options.tickMs)}`);
    for (const problem of info.invasion.problems) console.error(`sim-runner: invasion: ${problem}`);
    if (info.invasion.problems.length > 0) failed = true;
  }
  console.log(`sim-runner: tick time ${formatTickTimes(timer.summary())}`);

  const summary =
    `sim-runner: scenario ${scenario.name}, seed ${options.seed}, ${result.ticks}/${options.ticks} ticks, ` +
    `${GAME_MODULES.length} modules, ${result.eventCount} events, digest ${result.digest}, ` +
    `${result.violations.length} violations`;
  if (failed) {
    console.error(summary);
    return 1;
  }
  console.log(summary);
  return 0;
}

process.exitCode = await main();
