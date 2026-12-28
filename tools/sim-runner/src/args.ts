import { parseArgs } from 'node:util';
import { TIDE_PHASES, type TidePhase } from '@ronnage/shared';
import { CHEST_DEFAULTS } from './chest-scenario';
import { INVASION_DEFAULTS } from './invasion-scenario';
import { QUEST_DEFAULTS } from './quest-scenario';
import { SCENARIOS, WALKER_DEFAULTS, type ScenarioName } from './scenario';
import { SHOP_DEFAULTS } from './shop-scenario';
import { STEER_DEFAULTS } from './steer-scenario';
import { WORLD_DEFAULTS } from './world-scenario';

export interface CliOptions {
  ticks: number;
  seed: number;
  tickMs: number;
  bundle: string;
  scenario: ScenarioName;
  walkers: number;
  /** M4.6: scenario `steer` fails when the desync p95 reaches this (metres). */
  maxDesyncM: number;
  /** M6.2: fail when the tick p99 (wall clock) is above this many ms; undefined = report only. */
  maxTickP99Ms?: number;
  /** M4.15: scenario `walkers` picks targets anywhere in the zone (long walks). */
  far?: boolean;
  /** M4.15: scenario `steer` with the staff super mode of this speed factor. */
  superFactor?: number;
  /** P1: scenario `steer` on the shoals, from the beginning of this part of the tide on. */
  tide?: TidePhase;
  /** D2: scenario `walkers` with so many companions, on the content with them awake. */
  companions?: number;
  help: boolean;
}

/** Upper bound of --walkers (a sanity limit, not a capacity claim). */
export const MAX_WALKERS = 10_000;

export const USAGE = `Usage: pnpm sim:run [-- options]
  --ticks <n>      ticks to simulate (default 1000, shop ${SHOP_DEFAULTS.ticks}, chest ${CHEST_DEFAULTS.ticks}; invasion: ${INVASION_DEFAULTS.maxTicks} and
                   quests: ${QUEST_DEFAULTS.ticks}, both stop earlier when they are done)
  --seed <n>       RNG seed, integer (default 42)
  --tick-ms <n>    tick length in ms, integer (default 100 = 10 Hz)
  --hz <n>         tick rate like the server's TICK_RATE_HZ, integer 1-1000 (tick length 1000/n ms);
                   use instead of --tick-ms
  --bundle <path>  content bundle (default content/dist/content.bundle.json; run pnpm content:build)
  --scenario <s>   idle | walkers | combat | steer | loot | skills | invasion | world | shop | quests |
                   chest | chain (default walkers): walkers
                   spawns players that keep walking to random walkable targets (movement + AOI on
                   the zone map); combat makes every 2nd walker fight the nearest mob (attack every
                   2 s, respawn when dead); steer (M4.6) makes the walkers steer with movement.steer
                   (random angles, pauses, heartbeats, expiry, every 2nd runs) through a simulated
                   network of ${STEER_DEFAULTS.latency.baseMs} ms + 0-${STEER_DEFAULTS.latency.jitterMs} ms each way and measures the client
                   prediction desync (SteerPredictor vs steer_ack); loot (M5) is combat where the
                   fighters start with their starter kit, pick up their drops, equip better items,
                   drink draughts and destroy junk (fake InventoryService, ledger invariants;
                   M4.10: automatic pickup, every 3rd fighter switches it off and loots by hand);
                   skills (M7) is combat whose fighters take the classes with skills in turn and
                   use their known skills (skills.use) on their target whenever one is ready;
                   invasion (M5.1) starts the content's town invasion event.ashen_raid against
                   4 wardens and 2 rune mages inside the east gate, an idle character on the
                   square and a leaver who leaves during the fight and rejoins after the success
                   (fake InventoryService; rewards == eligible contributors, ledger checks).
                   world (M6.2) spreads the walkers over the road graph of the 1024 m zone, every
                   ${WORLD_DEFAULTS.travellerEvery}rd starts at a waystone and jumps between discovered stones (travel.start),
                   dead walkers respawn at respawn points; invariants discovery_monotonic,
                   travel_consistent, dormant_mob_idle; reports tick p50/p99, dormant share, memory.
                   shop (M6) puts characters next to every trader of the zone: they hunt, talk, sell,
                   buy, take back (double click), wear, walk away and disconnect behind a sale
                   (fake InventoryService with a commit delay; invariants money_never_negative,
                   buyback_once, session_in_range).
                   quests (M6.1) lets new characters of both classes play the first chapter of the
                   story to its end, ${QUEST_DEFAULTS.simultaneous} of them at once; every 3rd takes side quests and contracts
                   too, every 4th loses its connection behind each hand-in (fake InventoryService
                   and quest rows; invariants quest_log_valid, quest_use_still,
                   quest_turn_in_bounded, quest_paid_once).
                   chest (M6.5) puts the two characters of every account beside keepers of the chests: they
                   put, take, split, sort and move money, also both at once, lose their connection behind a
                   move and now and then the answer of the database (chests are switched on whatever
                   balance.chest.enabled says; invariants chest_nothing_made_or_lost,
                   chest_ledger_matches, chest_view_matches_db).
                   chain (R2.3) plays the chain of events event.foreign_fire of the real content to each of
                   its ends: one warden, one mage, three and five, the two alone once more with a restart
                   in every step and in the aftermath (many simulations; --ticks, --walkers do not count).
                   Every scenario populates the zone with its mobs (spawn.populate) and checks the
                   skill invariants (mp_non_negative, cooldown_respected, effects_capped,
                   cast_not_moving, skill_approach_valid).
  --walkers <n>    number of walkers, integer 0-${MAX_WALKERS} (default ${WALKER_DEFAULTS.walkers}, world ${WORLD_DEFAULTS.walkers}, shop ${SHOP_DEFAULTS.walkers}, quests ${QUEST_DEFAULTS.walkers}, chest ${CHEST_DEFAULTS.walkers})
  --max-desync-m <m>
                   scenario steer: fail when the desync p95 is >= m metres (default ${STEER_DEFAULTS.maxDesyncM})
  --far            scenario walkers (M4.15): targets anywhere in the zone (long walks, ADR 0048)
  --super-factor <f>
                   scenario steer (M4.15): every walker is in the staff super mode with this speed
                   factor (1-4; content moderation.gm.super_speed_factor is 3)
  --tide <part>    scenario steer (P1): everybody walks about on the shoals, the run begins with this part
                   of the tide: ${TIDE_PHASES.join(' | ')}
  --companions <n> scenario walkers (D2): so many of them have a companion with them (0-50), whether the content lets
                   companions sleep or not
  --max-tick-p99-ms <ms>
                   fail when the tick time p99 (wall clock of sim.step) is above ms (default: report
                   only; the M6.2 target is < 30 ms)
  --help           show this help

Exit 1 on an invariant violation, a sim error, a failed walker spawn, a failed spawn.populate,
when fewer than half of the walkers' moves (steer: new steering intents) were accepted (answers
"not_implemented" of a skeleton do not count) or, in scenario steer, when no ack was comparable or
the desync p95 reached --max-desync-m, or, in scenario skills, when skill uses were issued but
none was accepted, or, in scenario loot, when drops fell but the automatic or the manual
pickup never committed one, or, in scenario invasion, when the invasion did not succeed or its rewards,
ledger or leaver checks failed, or, in scenario shop, when a kind of trade never happened, a shop never
opened or a transaction failed, or, in scenario quests, when somebody got stuck, fewer than 90 % finished
the chapter or a reward did not come exactly once, or, in scenario chest, when a kind of move never happened, or, in scenario
chain, when a way ended elsewhere or somebody was not paid exactly once.`;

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

/** Same range as `moderation.gm.super_speed_factor` (plus 1 = off). */
function superFactor(raw: string): number {
  const value = positiveNumber('super-factor', raw);
  if (value < 1 || value > 4) {
    throw new CliArgsError(`--super-factor must be in 1-4, got "${raw}"`);
  }
  return value;
}

function tidePhase(raw: string): TidePhase {
  const phase = TIDE_PHASES.find((one) => one === raw);
  if (!phase)
    throw new CliArgsError(`--tide must be one of ${TIDE_PHASES.join(', ')}, got "${raw}"`);
  return phase;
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
        ticks: { type: 'string' },
        seed: { type: 'string', default: '42' },
        'tick-ms': { type: 'string' },
        hz: { type: 'string' },
        bundle: { type: 'string', default: defaultBundle },
        scenario: { type: 'string', default: 'walkers' },
        walkers: { type: 'string' },
        'max-tick-p99-ms': { type: 'string' },
        'max-desync-m': { type: 'string', default: String(STEER_DEFAULTS.maxDesyncM) },
        far: { type: 'boolean', default: false },
        'super-factor': { type: 'string' },
        tide: { type: 'string' },
        companions: { type: 'string' },
        help: { type: 'boolean', default: false },
      },
    }));
  } catch (error) {
    throw new CliArgsError(error instanceof Error ? error.message : String(error));
  }
  const scenario = scenarioName(values.scenario);
  return {
    ticks: values.ticks === undefined ? defaultTicks(scenario) : integer('ticks', values.ticks, 1),
    seed: integer('seed', values.seed, Number.MIN_SAFE_INTEGER),
    tickMs: tickLength(values['tick-ms'], values.hz),
    bundle: values.bundle,
    scenario,
    walkers:
      values.walkers === undefined
        ? defaultWalkers(scenario)
        : integer('walkers', values.walkers, 0, MAX_WALKERS),
    maxDesyncM: positiveNumber('max-desync-m', values['max-desync-m']),
    ...(values['max-tick-p99-ms'] === undefined
      ? {}
      : { maxTickP99Ms: positiveNumber('max-tick-p99-ms', values['max-tick-p99-ms']) }),
    ...(values.far ? { far: true } : {}),
    ...(values['super-factor'] === undefined
      ? {}
      : { superFactor: superFactor(values['super-factor']) }),
    ...(values.tide === undefined ? {} : { tide: tidePhase(values.tide) }),
    ...(values.companions === undefined
      ? {}
      : { companions: integer('companions', values.companions, 0, 50) }),
    help: values.help,
  };
}

/** Default `--walkers`: 50, the world scenario 300 (M6.2), the shop scenario 40 (M6), quests 40 (M6.1). */
export function defaultWalkers(scenario: ScenarioName): number {
  if (scenario === 'quests') return QUEST_DEFAULTS.walkers;
  if (scenario === 'shop') return SHOP_DEFAULTS.walkers;
  if (scenario === 'chest') return CHEST_DEFAULTS.walkers;
  return scenario === 'world' ? WORLD_DEFAULTS.walkers : WALKER_DEFAULTS.walkers;
}

/** Default `--ticks`: 1000, the shop scenario 3000, the invasion scenario its upper bound (it stops when done). */
export function defaultTicks(scenario: ScenarioName): number {
  if (scenario === 'quests') return QUEST_DEFAULTS.ticks;
  if (scenario === 'shop') return SHOP_DEFAULTS.ticks;
  if (scenario === 'chest') return CHEST_DEFAULTS.ticks;
  return scenario === 'invasion' ? INVASION_DEFAULTS.maxTicks : DEFAULT_TICKS;
}

const DEFAULT_TICKS = 1000;

function scenarioName(raw: string): ScenarioName {
  const name = SCENARIOS.find((s) => s === raw);
  if (name === undefined) {
    throw new CliArgsError(`--scenario must be one of ${SCENARIOS.join(', ')}, got "${raw}"`);
  }
  return name;
}
