/**
 * Usage: tsx src/cli.ts [--ticks 1000] [--seed 42] [--tick-ms 100 | --hz 10] [--bundle <path>]
 *                       [--scenario idle|walkers|combat|steer|loot|skills|invasion|world|shop|quests|chest|chain]
 *                       [--walkers 50] [--max-desync-m 0.5] [--max-tick-p99-ms 30] [--far] [--super-factor 3] [--tide rising] [--companions 8]
 * Exit codes: 0 = no violations, 1 = invariant violation, sim error, failed walker spawn, failed
 * spawn.populate, fewer than half of the walkers' moves accepted or (steer) desync p95 at or above
 * the limit, (skills) skill uses issued but none accepted, (loot, M4.10) drops but no automatic or
 * no manual pickup, (invasion) no success or failed reward,
 * ledger or leaver checks, (shop) a kind of trade that never happened,
 * (chest) a kind of move that never happened,
 * (chain) a way through the chain that ended elsewhere or was not paid exactly once,
 * (quests) a stuck character, too few finishers or a reward that did not come exactly once, (any) tick p99 above --max-tick-p99-ms, 2 = bad input.
 */
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseContentBundle, type ContentBundle } from '@ronnage/content-schema';
import { GAME_MODULES, pathScratchCells } from '@ronnage/sim';
import { CliArgsError, parseCliArgs, USAGE } from './args';
import { DEFAULT_INVARIANTS, digestOf, runSimulation } from './index';
import { formatCombatStats } from './combat-scenario';
import { formatInvasionStats } from './invasion-scenario';
import { evaluateLoot, formatLootStats } from './loot-scenario';
import { ScenarioError } from './nav';
import { createScenario } from './create-scenario';
import {
  evaluateMoves,
  evaluateSits,
  formatMoveStats,
  formatSitStats,
  type Scenario,
} from './scenario';
import { evaluateQuests, formatQuestStats } from './quest-scenario';
import { evaluateChest, formatChestStats } from './chest-scenario';
import { chainPlays, formatChainPlay } from './chain-scenario';
import { evaluateShop, formatShopStats } from './shop-scenario';
import { evaluateSkills, formatSkillStats } from './skills-scenario';
import { evaluateDesync, formatDesync, formatSteerStats } from './steer-scenario';
import { formatTickTimes, TickTimer } from './tick-timer';
import { formatWorldStats } from './world-scenario';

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

  // Many short simulations, with restarts in between: no `Scenario` of one run.
  if (options.scenario === 'chain') return runChain(content, options.seed);

  let scenario: Scenario;
  try {
    scenario = createScenario(options.scenario, {
      content,
      seed: options.seed,
      walkers: options.walkers,
      ...(options.far ? { far: true } : {}),
      ...(options.superFactor === undefined ? {} : { superFactor: options.superFactor }),
      ...(options.tide === undefined ? {} : { tide: options.tide }),
      ...(options.companions === undefined ? {} : { companions: options.companions }),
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
    content: scenario.content ?? content,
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
      info.scenario === 'skills' ||
      info.scenario === 'world') &&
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
    if (info.sits) {
      const sitVerdict = evaluateSits(info.sits);
      if (!sitVerdict.ok) {
        console.error(`sim-runner: ${sitVerdict.reason}`);
        failed = true;
      }
    }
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
  if (info.loot) {
    console.log(`sim-runner: loot in ${info.zoneId}: ${formatLootStats(info.loot)}`);
    if (info.scenario === 'loot') {
      const verdict = evaluateLoot(info.loot);
      if (verdict.status === 'skipped') {
        console.warn(`sim-runner: loot pickup check skipped: ${verdict.reason}`);
      } else if (verdict.status === 'fail') {
        console.error(
          `sim-runner: auto pickups ${verdict.autoPickups}, manual pickups ${verdict.manualPickups} (both must be > 0)`,
        );
        failed = true;
      }
    }
  }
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
  if (info.world)
    console.log(`sim-runner: world in ${info.zoneId}: ${formatWorldStats(info.world)}`);
  if (info.shop) {
    const failures = Object.entries(info.spawnFailures ?? {}).map(([r, n]) => `${r} ${n}`);
    console.log(
      `sim-runner: traders in ${info.zoneId}: ${info.spawned}/${info.walkers} spawned; ` +
        formatShopStats(info.shop),
    );
    const problems = [
      ...failures.map((text) => `failed spawns: ${text}`),
      ...evaluateShop(info.shop),
    ];
    for (const problem of problems) console.error(`sim-runner: shop: ${problem}`);
    if (problems.length > 0) failed = true;
  }
  if (info.quests) {
    console.log(
      `sim-runner: readers in ${info.zoneId}: ${info.spawned}/${info.walkers} spawned; ` +
        formatQuestStats(info.quests),
    );
    const problems = [
      ...Object.entries(info.spawnFailures ?? {}).map(([r, n]) => `failed spawns: ${r} ${n}`),
      ...evaluateQuests(info.quests),
    ];
    for (const problem of problems) console.error(`sim-runner: quests: ${problem}`);
    if (problems.length > 0) failed = true;
  }
  if (info.chest) {
    console.log(
      `sim-runner: chests in ${info.zoneId}: ${info.spawned}/${info.walkers} spawned; ` +
        formatChestStats(info.chest),
    );
    const problems = [
      ...Object.entries(info.spawnFailures ?? {}).map(([r, n]) => `failed spawns: ${r} ${n}`),
      ...evaluateChest(info.chest),
    ];
    for (const problem of problems) console.error(`sim-runner: chest: ${problem}`);
    if (problems.length > 0) failed = true;
  }
  const times = timer.summary();
  console.log(`sim-runner: tick time ${formatTickTimes(times)}`);
  // M6.2: memory of the run (process-wide; the A* scratch is shared by every search).
  const memory = process.memoryUsage();
  const mb = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);
  console.log(
    `sim-runner: memory rss ${mb(memory.rss)} MB, heap ${mb(memory.heapUsed)} MB, ` +
      `A* scratch ${pathScratchCells()} cells (${mb(pathScratchCells() * 20)} MB)`,
  );
  if (options.maxTickP99Ms !== undefined && times.p99Ms > options.maxTickP99Ms) {
    console.error(
      `sim-runner: tick p99 ${times.p99Ms.toFixed(2)} ms is above --max-tick-p99-ms ${options.maxTickP99Ms}`,
    );
    failed = true;
  }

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

/** R2.3: every way through „Cizí oheň“ (chain-scenario.ts). */
function runChain(content: ContentBundle, seed: number): number {
  let [plays, ticks, violations] = [0, 0, 0];
  let failed = false;
  const digests: string[] = [];
  try {
    for (const summary of chainPlays(content, seed)) {
      console.log(`sim-runner: ${formatChainPlay(summary)}`);
      for (const problem of summary.problems) {
        console.error(`sim-runner: chain: ${summary.name}: ${problem}`);
        failed = true;
      }
      plays += 1;
      ticks += summary.play.ticks;
      violations += summary.play.violations.length;
      digests.push(summary.play.digest);
    }
  } catch (error) {
    if (!(error instanceof ScenarioError)) throw error;
    console.error(`sim-runner: scenario chain: ${error.message}`);
    return 2;
  }
  const line =
    `sim-runner: scenario chain, seed ${seed}, ${plays} plays, ${ticks} ticks, ` +
    `digest ${digestOf(digests)}, ${violations} violations`;
  if (failed) console.error(line);
  else console.log(line);
  return failed ? 1 : 0;
}

process.exitCode = await main();
