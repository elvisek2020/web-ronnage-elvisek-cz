/**
 * Usage: pnpm e2e [-- [m1|m2|m3|m4|verify|reset|report|play|look|nav|steer|chat|rest|loot|skills|events|raid|bots|fame|settings|guest|delete|admin|world|shop|chest|quest|town|wilds|ashfolk|chain|summit|answers|tide|shoals|party|companion|castle|maintenance|game|shell|assets|manifest|entrypoint|all] [--base-url http://127.0.0.1:8080]]
 * Scenarios: `m1` (default, gameplay acceptance of M1; M4.9 step 3b: account A fills its three
 * character slots, the fourth is refused with 409 `character_limit_reached`, joins with the second
 * character), `m2` (movement, AOI, persistence),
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
 * stack's database, see tools/e2e/README.md), `rest` (M4.8/M4.9 sitting: sit_state, PlayerState.sitting,
 * seated move_to/steer/far attack refused with error.sit_stand_first, sit refused in combat, seated
 * regeneration ≥ 2.5× standing, stand up),
 * `loot` (M5 drops, loot rights, pickup, equipment and stats, destroy, inventory after a relog;
 * M4.10: protected drop untouched by a neighbour's auto pickup, an automatic pickup without any
 * pickup message, an untouched drop's protection 10 s / `expiring` / gone within 15 s + 2 s),
 * `skills` (M7 skills and hotbar: known skills, default hotbar, self buff + cooldown refusal +
 * expiry, a damage skill on a beginner mob in `combat_events`, hotbar_set / hotbar_rejected, the
 * bar survives a rejoin), `events` (M5.1 town invasion: GM-started drill, two fighters, one reward
 * each also after a rejoin, the XP boost doubles a kill, CLI start/stop; needs the moderation,
 * events and inventory CLIs), `raid` (M4.16: the whole town raid won by a GM in the super mode; a
 * beginner with a few blows and the GM get the rewards of their own levels exactly once, a bystander
 * nothing; about 3 minutes, same CLIs, in no list), `bots` (M4.19: an admin switches the life and a load
 * test on, the gathered bots are in sight, the report has every step, stop is at once; about 6 minutes, needs
 * the moderation CLI and the compose profile `bots`, in no list), `fame` (M4.19 hall of fame: refusals, order and ranks, the walk to a totem,
 * a fresh character with the next numbers; about a minute), `settings` (M4.16 settings in the account: two
 * devices, newest change, older format, merged fog, foreign and deleted character, limits), `guest` (G1: „Hrát jako host“ without an
 * e-mail, silent in the chat, the same key twice, an account through the mail sink, the own name, the same things after all of it; needs
 * guests on the server), `delete` (M4.11 character deletion on two fresh accounts: typed-name
 * confirmation 400, foreign/unknown/malformed id 404, no token 401, in the zone 409
 * `character_online`, 204, name reuse, the limit counts live characters, join with the deleted id
 * 4005, empty list after deleting all), `admin` (M4.10 admin menu commands: player `who` refused, GM `who`
 * list, give, maintenance announce admin-only, admin announce → `scheduled` for everybody, cancel
 * → `cancelled`, audit; M4.12: bug report inbox list/show/mark, player lookup, in-game ban → 4008
 * and login 403, rank and self refusals, offline mute/unmute, unban and rejoin; needs the
 * moderation, maintenance and bug report CLIs), `world` (M6.2 1 km world: a
 * fresh character runs Lipovec → Návrší → Rákosná → Sedlo, discovers the stones, travels by
 * waystone, cooldown refusal, discoveries after a relog exactly once), `shop` (M6 NPC dialogue and
 * trading: walk to a trader, conditions, buy, sell, buy back once, refusals, walking away, a rejoin,
 * ledger with the NPC as source; needs the moderation and inventory CLIs), `chest` (M6.5: the own and the shared chest
 * with two characters of one account: level rule, parts of stacks, a race for one thing, leaving in the middle, zero-sum
 * ledger; same CLIs plus the database for the level), `quest` (M6.1: the first four
 * quests of the story, a double hand-in, an interrupted object, leaving in the middle, a full bag, daily
 * contracts, the log against the `quests` CLI; same CLIs as `shop`), `town` (M6.3: the port town Kotvín: by
 * waystone there, on foot over quay, pier and bridge to the lighthouse, a second client, WASD along the
 * wall, a relog on the pier, two shops, two quests; same CLIs plus the database for the level),
 * `wilds` (M4.18: burning ground and a rare hunt played to its end; about 2 minutes, same CLI and database as `town`),
 * `ashfolk` (R2.2: the camps of the Popeláři and three quests of chapter 7; about 5 minutes, the same needs and the events CLI),
 * `chain` (R2.3: a drill of a chain of events: start by the CLI, put the fire out, one reward, stop; about 1 minute, the needs of
 * `events` and the test database),
 * `summit` (R2.4: the arch to the top of Černá Hláska, everybody's own guardian, the last quest of chapter 7; about 1 minute, the needs
 * of `ashfolk`),
 * `answers` (R3: staff plays with a lent answer, a player knows nothing of it; with a `question` in content/branches.yaml also the whole
 * trial „Dva stíny“: two shadows, an answer, a button for skill points, another answer for a candle; about 80 seconds, the needs of `summit`),
 * `tide` (P1: the boat from Kotvín to Brodec, the find of the day, with RONNAGE_E2E_WORLD_CLOCK_CMD a whole tide; about 1 minute, with it 7; the
 * needs of `town`),
 * `shoals` (P2 to P5: a crab in a bucket, the cabin in the sand and its private fight, the lamps of „Velká voda“ from the CLI, with
 * RONNAGE_E2E_WORLD_CLOCK_CMD Pan domácí with the flood, his two lamps and his contract; about 3 minutes, with it 6, the needs of `summit`),
 * `party` (D1 „Družina“: two friends and a third who hears nothing: list, card, one creature for both, „Srovnat krok“, „Sejít se“, another
 * page, together again, with RONNAGE_E2E_RESTART_CMD after a real restart, a block; about 80 seconds, mail sink and test database, skips itself
 * where the bond sleeps),
 * `companion` (D2 Toník: his quest as a guest, the first whistle, he follows, waits and goes home, comes on foot after a stone, sits at home while
 * a friend of the bond is there, stays out of a camp, throws one pebble; about 4 minutes, mail sink and test database, skips itself where he sleeps),
 * `castle` (H1: a guest of level 1 walks from Lipovec to the castle Strážov and up its tower, nobody touches him; about 5 minutes, only a server
 * with guests, skips itself without),
 * `maintenance` (P1.2 announced maintenance through the operator CLI:
 * cancel before the time, close at the time with the per-second reminders, `closing`, 4010 and the
 * close, join refused with 4010, cancel reopens at the saved position, optional server restart;
 * disconnects everyone, so it runs last), `game` (verify + reset + report + m1 + m2 + m3 + m4 +
 * play + look + nav + steer + chat + rest + loot + skills + events + settings + guest + fame + delete + admin + world +
 * shop + chest + quest + town + wilds + ashfolk + chain + summit + answers + tide + shoals + party + companion + castle + maintenance),
 * `entrypoint` (nginx container: SPA assets, internal 404s, no CORS, body limit, /verify-email and
 * /reset-password; compose stack only), `shell` (M4.4 client shell: bundle wiring, art/audio slots,
 * protocol version; built client), `assets` (M4.3 asset delivery only: CREDITS.md, GLB type and
 * cache; nginx with the built client), `manifest` (M4.3.1: every file of content/assets.yaml served
 * byte-identical, no planned entry, budgets; any entrypoint), `all` (entrypoint + M4.3 asset
 * delivery + manifest + shell + game).
 * Env: RONNAGE_E2E_BASE_URL, RONNAGE_E2E_PASSWORD, RONNAGE_E2E_MAIL_SINK_URL, M4.7 `chat`:
 * RONNAGE_E2E_MODERATION_CMD, RONNAGE_E2E_DATABASE_URL, RONNAGE_E2E_MODERATION_POLL_S, P1.2
 * `maintenance`: RONNAGE_E2E_MAINTENANCE_CMD, RONNAGE_E2E_MAINTENANCE_POLL_S,
 * RONNAGE_E2E_MAINTENANCE_DRAIN_S, RONNAGE_E2E_RESTART_CMD, M5.1 `events`: RONNAGE_E2E_EVENTS_CMD,
 * RONNAGE_E2E_INVENTORY_CMD, M4.10 `admin`: RONNAGE_E2E_MODERATION_CMD, RONNAGE_E2E_MAINTENANCE_CMD,
 * RONNAGE_E2E_DATABASE_URL, RONNAGE_E2E_MAINTENANCE_POLL_S, M4.12 `admin`: RONNAGE_E2E_REPORTS_CMD
 * (optional, derived from the moderation command), M6.1 `quest`: RONNAGE_E2E_QUESTS_CMD (optional,
 * derived from the inventory command) (also read from tools/e2e/.env if
 * present; variables already set in the environment win).
 * Exit codes: 0 = all checks passed, 1 = a check failed, 2 = bad arguments.
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { runAdmin } from './admin-scenario';
import { runAnswers } from './answers-scenario';
import { runAshfolk } from './ashfolk-scenario';
import { runBotsScenario } from './bots';
import { runChain } from './chain-scenario';
import { runSummit } from './summit-scenario';
import { runShoals } from './shoals-scenario';
import { runTide } from './tide-scenario';
import { runCastle } from './castle-scenario';
import { runChat } from './chat-scenario';
import { runChest } from './chest-scenario';
import { runDelete } from './delete-scenario';
import { runEntrypoint } from './entrypoint';
import { runEvents } from './events-scenario';
import { runFame } from './fame-scenario';
import { runGuest } from './guest-scenario';
import { runLook, runLookAssets } from './look';
import { runLoot } from './loot-scenario';
import { runM1 } from './m1';
import { runM2 } from './m2';
import { runM3 } from './m3';
import { runM4 } from './m4';
import { runMaintenance } from './maintenance-scenario';
import { runManifest } from './manifest';
import { runNav } from './nav';
import { runCompanion } from './companion-scenario';
import { runParty } from './party-scenario';
import { runPlay } from './play';
import { runQuest } from './quest-scenario';
import { runRaid } from './raid-scenario';
import { runReport } from './report-scenario';
import { runReset } from './reset-scenario';
import { runRest } from './rest';
import { runSettings } from './settings-scenario';
import { runShell } from './shell';
import { runShop } from './shop-scenario';
import { runSkills } from './skills';
import { runSteer } from './steer';
import { runTown } from './town-scenario';
import { runVerify } from './verify-scenario';
import { runWorld } from './world';
import { runWilds } from './world-wilds-scenario';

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
  rest: [runRest],
  loot: [runLoot],
  skills: [runSkills],
  /** M5.1: town invasion drill (GM + CLI), rewards, XP boost. */
  events: [runEvents],
  /** M4.16: the whole raid with its rewards by level; long, so in no list. */
  raid: [runRaid],
  /** M4.19: the server's bots: life, load test, report, stop; long and alone, so in no list. */
  bots: [runBotsScenario],
  /** M4.19: „Síň slávy“ (GET /api/hall-of-fame) on fresh accounts. */
  fame: [runFame],
  /** M4.16: settings that follow the player (GET and PUT /api/settings) on fresh accounts. */
  settings: [runSettings],
  /** G1: from „Hrát jako host“ to an account and an own name; needs guests on the server and the mail sink. */
  guest: [runGuest],
  /** M4.11: character deletion (DELETE /api/characters/:id) on fresh accounts. */
  delete: [runDelete],
  /**
   * M4.10 + M4.12: admin menu GM commands (who, give, maintenance announce/cancel, bug report
   * inbox, lookup, ban/unban, offline mute); before `maintenance`.
   */
  admin: [runAdmin],
  /** M6.2: the 1 km world: walk Lipovec → Návrší → Rákosná → Sedlo, discoveries, waystone travel. */
  world: [runWorld],
  /** M6: NPC dialogue and trading (buy, sell, buy back, refusals, ledger); before `maintenance`. */
  shop: [runShop],
  /** M6.5: the chests with two characters of one account; before `maintenance`. */
  chest: [runChest],
  /** M6.1: the first quests of the story, contracts, exactly-once hand-ins; before `maintenance`. */
  quest: [runQuest],
  /** M6.3: Kotvín: travel, walk, shops, quests, relog on the pier; before `maintenance`. */
  town: [runTown],
  /** M4.18: ground that hurts and a rare hunt until the mob is down; before `maintenance`. */
  wilds: [runWilds],
  /** R2.2: the camps of the Popeláři and the beginning of chapter 7; before `maintenance`. */
  ashfolk: [runAshfolk],
  /** R2.3: a drill of a chain of events (CLI), one fire, one reward; before `maintenance`. */
  chain: [runChain],
  /** R2.4: the portal of Černá Hláska, a private fight, the end of chapter 7; before `maintenance`. */
  summit: [runSummit],
  /** R3: a lent answer, and the whole trial once content/branches.yaml has a question; before `maintenance`. */
  answers: [runAnswers],
  /** P1: the boat to Brodec, a find, a whole tide with a moved clock; it may start the server again, before `maintenance`. */
  tide: [runTide],
  /** P2 to P5: what lives on the shoals: a tenant, a private fight, Velká voda, with a moved clock Pan domácí and his lamps; before `maintenance`. */
  shoals: [runShoals],
  /** D1: a bond of two and a third who hears nothing; it may start the server again, before `maintenance`. */
  party: [runParty],
  /** D2: Toník goes with whoever is alone, a guest where the door is open; before `maintenance`. */
  companion: [runCompanion],
  /** H1: a guest of level 1 on foot from Lipovec to the top of the castle's tower; needs only a server with guests. */
  castle: [runCastle],
  /** P1.2: disconnects everyone at its time, so it is always last in a list. */
  maintenance: [runMaintenance],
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
    runRest,
    runLoot,
    runSkills,
    runEvents,
    runSettings,
    runGuest,
    runFame,
    runDelete,
    runAdmin,
    runWorld,
    runShop,
    runChest,
    runQuest,
    runTown,
    runWilds,
    runAshfolk,
    runChain,
    runSummit,
    runAnswers,
    runTide,
    runShoals,
    runParty,
    runCompanion,
    runCastle,
    runMaintenance,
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
    runRest,
    runLoot,
    runSkills,
    runEvents,
    runSettings,
    runGuest,
    runFame,
    runDelete,
    runAdmin,
    runWorld,
    runShop,
    runChest,
    runQuest,
    runTown,
    runWilds,
    runAshfolk,
    runChain,
    runSummit,
    runAnswers,
    runTide,
    runShoals,
    runParty,
    runCompanion,
    runCastle,
    runMaintenance,
  ],
} as const;
type ScenarioName = keyof typeof SCENARIOS;

const USAGE =
  'usage: pnpm e2e [-- [m1|m2|m3|m4|verify|reset|report|play|look|nav|steer|chat|rest|loot|skills|events|raid|bots|fame|settings|guest|delete|admin|world|shop|chest|quest|town|wilds|ashfolk|chain|summit|answers|tide|shoals|party|companion|castle|maintenance|game|shell|assets|manifest|entrypoint|all] [--base-url <url>]]  (default http://127.0.0.1:8080)';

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
