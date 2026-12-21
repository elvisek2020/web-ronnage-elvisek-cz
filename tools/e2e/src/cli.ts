/**
 * Usage: pnpm e2e [-- [m1|m2|m3|m4|verify|reset|report|play|look|nav|steer|chat|game|shell|assets|manifest|entrypoint|all] [--base-url http://127.0.0.1:8080]]
 * Scenarios: `m1` (default, gameplay acceptance of M1), `m2` (movement, AOI, persistence),
 * `m3` (mobs, combat, death and respawn), `m4` (XP, level-up, progress persistence), `verify`
 * (M4.1 e-mail verification through the dev mail sink), `reset` (P1 password reset through the
 * dev mail sink), `report` (P1 in-game bug report endpoint), `play` (M4.2 playability: beginner
 * meadow to level 2, ford, partial path / detour, fresh level after leaving), `look` (M4.3
 * appearance: validation, storage, others see it, rejoin), `nav` (M4.5 running: run_state, run
 * speed, re-timed path, combat lockout, MobState aggressive/targetId, minimap click, world guide in
 * the bundle), `steer` (M4.6 keyboard steering: steer_ack cadence and exact positions, sliding
 * along the west town wall, release, expiry, superseded by move_to, running, auto-attack cancel,
 * rate limit), `chat` (M4.7 chat and moderation: say, whisper, filter, rate limit, block, report,
 * GM mute/announce/kick through a CLI-granted role, CLI ban → 4008; needs the operator CLI and the
 * stack's database, see tools/e2e/README.md), `game` (verify + reset + report + m1 + m2 + m3 + m4
 * + play + look + nav + steer + chat),
 * `entrypoint` (nginx container: SPA assets, internal 404s, no CORS, body limit, /verify-email and
 * /reset-password; compose stack only), `shell` (M4.4 client shell: bundle wiring, art/audio slots,
 * protocol version; built client), `assets` (M4.3 asset delivery only: CREDITS.md, GLB type and
 * cache; nginx with the built client), `manifest` (M4.3.1: every file of content/assets.yaml served
 * byte-identical, no planned entry, budgets; any entrypoint), `all` (entrypoint + M4.3 asset
 * delivery + manifest + shell + game).
 * Env: RONNAGE_E2E_BASE_URL, RONNAGE_E2E_PASSWORD, RONNAGE_E2E_MAIL_SINK_URL, M4.7 `chat`:
 * RONNAGE_E2E_MODERATION_CMD, RONNAGE_E2E_DATABASE_URL, RONNAGE_E2E_MODERATION_POLL_S (also read from
 * tools/e2e/.env if present; variables already set in the environment win).
 * Exit codes: 0 = all checks passed, 1 = a check failed, 2 = bad arguments.
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { runChat } from './chat-scenario';
import { runEntrypoint } from './entrypoint';
import { runLook, runLookAssets } from './look';
import { runM1 } from './m1';
import { runM2 } from './m2';
import { runM3 } from './m3';
import { runM4 } from './m4';
import { runManifest } from './manifest';
import { runNav } from './nav';
import { runPlay } from './play';
import { runReport } from './report-scenario';
import { runReset } from './reset-scenario';
import { runShell } from './shell';
import { runSteer } from './steer';
import { runVerify } from './verify-scenario';

const SCENARIOS = {
  m1: [runM1],
  m2: [runM2],
  m3: [runM3],
  m4: [runM4],
  verify: [runVerify],
  reset: [runReset],
  report: [runReport],
  play: [runPlay],
  look: [runLook],
  nav: [runNav],
  steer: [runSteer],
  chat: [runChat],
  /** Gameplay scenarios of every milestone (works against `pnpm dev` too). */
  game: [
    runVerify,
    runReset,
    runReport,
    runM1,
    runM2,
    runM3,
    runM4,
    runPlay,
    runLook,
    runNav,
    runSteer,
    runChat,
  ],
  entrypoint: [runEntrypoint],
  /** M4.4 client shell (built client: compose entrypoint or `vite preview`). */
  shell: [runShell],
  /** M4.3.1: only the asset delivery checks of `all` (an nginx entrypoint with the built client). */
  assets: [runLookAssets],
  /** M4.3.1: every manifest file served byte-identical (nginx, vite preview or Vite dev). */
  manifest: [runManifest],
  /** M4.3: `runLookAssets` (CREDITS.md, GLB type and cache) belongs to the nginx checks. */
  all: [
    runEntrypoint,
    runLookAssets,
    runManifest,
    runShell,
    runVerify,
    runReset,
    runReport,
    runM1,
    runM2,
    runM3,
    runM4,
    runPlay,
    runLook,
    runNav,
    runSteer,
    runChat,
  ],
} as const;
type ScenarioName = keyof typeof SCENARIOS;

const USAGE =
  'usage: pnpm e2e [-- [m1|m2|m3|m4|verify|reset|report|play|look|nav|steer|chat|game|shell|assets|manifest|entrypoint|all] [--base-url <url>]]  (default http://127.0.0.1:8080)';

function loadLocalEnv(): void {
  const file = fileURLToPath(new URL('../.env', import.meta.url));
  if (!existsSync(file)) return;
  for (const [key, value] of Object.entries(parseEnv(readFileSync(file, 'utf8')))) {
    if (process.env[key] === undefined && value !== undefined) process.env[key] = value;
  }
}

function isScenario(name: string): name is ScenarioName {
  return Object.hasOwn(SCENARIOS, name);
}

function parseArgs(argv: string[]): { scenario: ScenarioName; baseUrl: string } | string {
  let scenario = 'm1';
  let baseUrl = process.env.RONNAGE_E2E_BASE_URL || 'http://127.0.0.1:8080';
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') continue;
    if (arg === '--base-url') {
      const value = argv[++i];
      if (!value) return '--base-url needs a value';
      baseUrl = value;
    } else if (arg === '--help' || arg === '-h') {
      return USAGE;
    } else if (arg?.startsWith('-')) {
      return `unknown option "${arg}"`;
    } else if (arg !== undefined) {
      scenario = arg;
    }
  }
  if (!isScenario(scenario)) {
    return `unknown scenario "${scenario}" (known: ${Object.keys(SCENARIOS).join(', ')})`;
  }
  try {
    const url = new URL(baseUrl);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'base URL must be http(s)';
  } catch {
    return `invalid base URL "${baseUrl}"`;
  }
  return { scenario, baseUrl };
}

loadLocalEnv();
const args = parseArgs(process.argv.slice(2));
if (typeof args === 'string') {
  console.error(`e2e: ${args}`);
  if (args !== USAGE) console.error(USAGE);
  process.exitCode = 2;
} else {
  const started = Date.now();
  try {
    for (const run of SCENARIOS[args.scenario]) {
      await run({ baseUrl: args.baseUrl, log: (line) => console.log(line) });
    }
    console.log(`e2e ${args.scenario}: OK (${((Date.now() - started) / 1000).toFixed(1)} s)`);
  } catch (error) {
    console.error(
      `e2e ${args.scenario}: FAILED: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  }
  // SDK sockets/timers must not keep a finished run alive; an unref'd timer only fires if
  // something else still holds the event loop open.
  setTimeout(() => process.exit(), 1_000).unref();
}
