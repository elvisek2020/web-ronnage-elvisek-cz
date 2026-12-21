/**
 * Usage: pnpm loadtest [-- --bots 50 --duration 120 --base-url http://127.0.0.1:8080 ...]
 * Bot runner of M2 (docs/milestones/M2.md §8.2); see `--help` and tools/loadtest/README.md.
 * Env: RONNAGE_LOADTEST_PASSWORD, RONNAGE_LOADTEST_MAIL_SINK_URL (also read from tools/loadtest/.env
 * if present; variables already set in the environment win). Progress goes to stderr, the summary to stdout.
 * Exit codes: 0 = all bots joined, no errors and the assertions hold, 1 = failure, 2 = bad args.
 */
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { parseContentBundle, type ContentBundle } from '@ronnage/content-schema';
import {
  LOADTEST_DEFAULTS,
  LoadtestArgsError,
  parseLoadtestArgs,
  USAGE,
  type LoadtestOptions,
} from './args';
import { loadtestPassword } from './identity';
import { RunError, runBots } from './runner';
import { formatSummary, verdict } from './summary';

const repoRoot = resolve(import.meta.dirname, '../../..');

function loadLocalEnv(): void {
  const file = fileURLToPath(new URL('../.env', import.meta.url));
  if (!existsSync(file)) return;
  for (const [key, value] of Object.entries(parseEnv(readFileSync(file, 'utf8')))) {
    if (process.env[key] === undefined && value !== undefined) process.env[key] = value;
  }
}

async function loadBundle(path: string): Promise<ContentBundle> {
  // The default is relative to the repo; a given path to where `pnpm loadtest` was started
  // (pnpm runs the script inside tools/loadtest and keeps the caller's directory in INIT_CWD).
  const base =
    path === LOADTEST_DEFAULTS.bundle ? repoRoot : (process.env.INIT_CWD ?? process.cwd());
  const file = resolve(base, path);
  return parseContentBundle(JSON.parse(await readFile(file, 'utf8')));
}

async function main(): Promise<number> {
  loadLocalEnv();
  let options: LoadtestOptions;
  try {
    options = parseLoadtestArgs(process.argv.slice(2), process.env);
  } catch (error) {
    if (!(error instanceof LoadtestArgsError)) throw error;
    console.error(`loadtest: ${error.message}\n${USAGE}`);
    return 2;
  }
  if (options.help) {
    console.log(USAGE);
    return 0;
  }

  let content: ContentBundle;
  try {
    content = await loadBundle(options.bundle);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(
      `loadtest: cannot load the content bundle ${options.bundle} (run pnpm content:build)\n${reason}`,
    );
    return 2;
  }

  let summary;
  try {
    summary = await runBots(options, {
      content,
      password: loadtestPassword(),
      log: (line) => console.error(line),
    });
  } catch (error) {
    if (!(error instanceof RunError)) throw error;
    console.error(`loadtest: ${error.message}`);
    return 1;
  }

  const problems = verdict(summary, options);
  if (options.json) {
    console.log(JSON.stringify({ ...summary, ok: problems.length === 0, problems }, null, 2));
  } else {
    for (const line of formatSummary(summary)) console.log(line);
    console.log(
      problems.length === 0 ? 'loadtest: OK' : `loadtest: FAILED: ${problems.join('; ')}`,
    );
  }
  return problems.length === 0 ? 0 : 1;
}

process.exitCode = await main();
// SDK sockets/timers must not keep a finished run alive.
setTimeout(() => process.exit(), 1_000).unref();
