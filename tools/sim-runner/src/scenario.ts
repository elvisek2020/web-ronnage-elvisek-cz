/**
 * sim-runner scenarios (docs/milestones/M2.md §8.1). Pure and deterministic like the sim: time is
 * the tick number and randomness comes from a scenario PRNG seeded from the run seed, separate
 * from the simulation's own Rng (so the scenario never shifts the sim's random stream).
 *
 * - `idle`: no commands; only the invariants run (the M0/M1 behaviour).
 * - `walkers`: N players spawn through `presence.spawn` in tick 1 and keep walking to random
 *   walkable targets with `movement.move_to`, which exercises movement + AOI on the real map.
 *   M4.5: every walker with an even index sends `locomotion.set_run {run: true}` once in tick 2
 *   and runs from then on. M4.8: every 10th walker (`isSitter`) sits down (`rest.sit {sit:
 *   true}`) whenever it arrives and rests through its idle pause. M4.9 (stand up first): before
 *   its next `move_to` it sends `rest.sit {sit: false}` in the same tick (a move while seated is
 *   refused with `held`; such a refusal is counted as `moveHeld` and fails the run).
 * - `combat` (M3.md §8, src/combat-scenario.ts): walkers of which every 2nd fights mobs (M4.5:
 *   the fighters run too, so combat locks them).
 * - `steer` (M4.6, docs/milestones/M4.6.md §9.1, src/steer-scenario.ts): walkers steer with
 *   `movement.steer` through a simulated network, and a client `SteerPredictor` per walker
 *   measures the prediction desync.
 * - `loot` (M5, docs/milestones/M5.md §7, src/loot-scenario.ts): the combat scenario whose
 *   fighters start with their starter kit, pick up their drops, equip better items, drink draughts
 *   and destroy junk; commits through the fake InventoryService `autoCommitInventory`.
 * - `shop` (M6, docs/milestones/M6.md §15, src/shop-scenario.ts): characters next to every trader
 *   hunt, talk, sell, buy, take back, wear and disconnect in the middle of a sale.
 * - `quests` (M6.1, docs/milestones/M6.1.md §15, src/quest-scenario.ts): new characters play the first
 *   chapter of the story to its end; some lose the connection behind every hand-in.
 * - `chest` (M6.5, docs/modules/chest.md, src/chest-scenario.ts): the two characters of every account
 *   move things between their bags and chests, also at once and with lost connections and answers.
 * - `chain` (R2.3, docs/milestones/R2.md §20.2, src/chain-scenario.ts): a party plays every way through the chain
 *   of events; many simulations, the server falls between them.
 * - `skills` (M7, docs/milestones/M7.md §7.4, src/skills-scenario.ts): the combat scenario whose
 *   fighters are of the classes with skills (in turn) and use their known skills on their target
 *   whenever the snapshot says ready, besides the auto-attack.
 * - `invasion` (M5.1, docs/milestones/M5.1.md §6.6, src/invasion-scenario.ts): the content's town
 *   invasion against a small party of bots; stops when the invasion ended and its rewards are out.
 * - `world` (M6.2, docs/milestones/M6.2.md §13.1, src/world-scenario.ts): walkers on the road graph
 *   of the 1024 m zone, travellers that discover waystones and jump between them, respawn points
 *   and mob dormancy (invariants `discovery_monotonic`, `travel_consistent`, `dormant_mob_idle`).
 * Every scenario enqueues `spawn.populate` for its zone in tick 1 (mobs + AI run in all of them).
 */
import type { ContentBundle } from '@ronnage/content-schema';
import type { TidePhase } from '@ronnage/shared';
import {
  createRng,
  Dead,
  findPlayerEntity,
  isMoving,
  isSitting,
  LOCOMOTION_COMMANDS,
  MOVEMENT_COMMANDS,
  MOVEMENT_ERRORS,
  Position,
  PRESENCE_COMMANDS,
  REST_COMMANDS,
  SPAWN_COMMANDS,
  VITALS_COMMANDS,
  type EntityId,
  type MoveToPayload,
  type PopulatePayload,
  type RespawnPayload,
  type Rng,
  type SetRunPayload,
  type Simulation,
  type SitPayload,
  type SpawnInventory,
  type SpawnPayload,
  type TickReport,
} from '@ronnage/sim';
import type { Invariant } from './index';
import {
  createCombatInvariants,
  createEventInvariants,
  createLocomotionInvariants,
  createMovementInvariants,
  createProgressionInvariants,
  createRestInvariants,
  createSkillInvariants,
  createSteerInvariants,
} from './invariants';
import { cellIndexAt, reachableFrom, ScenarioError, scenarioGrid, type ScenarioGrid } from './nav';
import { createTideInvariants } from './tide-invariants';

export const SCENARIOS = [
  'idle',
  'walkers',
  'combat',
  'steer',
  'loot',
  'skills',
  'invasion',
  // M6.2 (src/world-scenario.ts)
  'world',
  // M6 (src/shop-scenario.ts)
  'shop',
  // M6.1 (src/quest-scenario.ts)
  'quests',
  // M6.5 (src/chest-scenario.ts)
  'chest',
  // R2.3 (src/chain-scenario.ts)
  'chain',
] as const;
export type ScenarioName = (typeof SCENARIOS)[number];

/** Mixed into the run seed for the scenario PRNG (M2.md §8.1). */
export const SCENARIO_SEED_SALT = 0x5bd1e995;

/** Defaults of the walkers scenario (M2.md §8.1). */
export const WALKER_DEFAULTS = {
  walkers: 50,
  /** Targets are random walkable points within this distance of the walker. */
  radiusM: 60,
  /** Idle pause after an arrival or a rejection: 0..idleMaxTicks ticks (uniform). */
  idleMaxTicks: 30,
  /** Targets closer than this are not picked (they would be trivial moves). */
  minTargetDistanceM: 1,
  /** Random tries per target pick before the walker idles again. */
  targetAttempts: 16,
} as const;

/** M4.8: walkers whose index has this remainder modulo 10 sit down at their idle pauses. */
export const SITTER_REMAINDER = 5;

/** M4.8: default sitter pick of the walkers scenario: a deterministic 10 % (no PRNG draw). */
export function isSitter(index: number): boolean {
  return index % 10 === SITTER_REMAINDER;
}

/** M4.8: `rest.sit {sit: true}` commands of the sitters and the resulting stand-ups. */
export interface SitStats {
  issued: number;
  accepted: number;
  /** Refused sits by `CommandResult.reason` (e.g. `in_combat` after a mob's hit). */
  rejected: Record<string, number>;
  /**
   * `rest.sit_changed {sitting: false}` of walkers by reason (M4.9: `command` from the walker's
   * own `sit: false` before its next walk, `attacked`, …).
   */
  stoodUp: Record<string, number>;
  /**
   * M4.9: walker `move_to` commands refused with `held` (moved while still seated). The scenario
   * stands its sitters up first, so anything above 0 is a failure (`evaluateSits`).
   */
  moveHeld: number;
}

/** M4.9: the sit acceptance check of the CLI: no walker move may be refused as `held`. */
export function evaluateSits(stats: SitStats): { ok: true } | { ok: false; reason: string } {
  if (stats.moveHeld === 0) return { ok: true };
  return { ok: false, reason: `${stats.moveHeld} walker moves refused as held (still seated)` };
}

/** One line of sit statistics for the CLI. */
export function formatSitStats(stats: SitStats): string {
  const part = (record: Readonly<Record<string, number>>): string =>
    Object.entries(record)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, count]) => `${key} ${count}`)
      .join(', ');
  const rejected = part(stats.rejected);
  const stood = part(stats.stoodUp);
  return (
    `sits ${stats.issued}: accepted ${stats.accepted}` +
    (rejected.length > 0 ? `, rejected (${rejected})` : '') +
    (stood.length > 0 ? `, stood up (${stood})` : '') +
    `, moveHeld ${stats.moveHeld}`
  );
}

/**
 * Reason the movement skeleton (designer phase, before the sim writer lands) returns for every
 * command. Such moves are counted but excluded from the acceptance ratio, so `pnpm sim:run` stays
 * green on the skeleton; with the real module the count is 0.
 */
export const NOT_IMPLEMENTED_REASON = 'not_implemented';

export interface MoveStats {
  /** `movement.move_to` commands the scenario issued (and the sim answered). */
  issued: number;
  accepted: number;
  /** Rejected moves by `CommandResult.reason`. */
  rejected: Record<string, number>;
  /** Target picks that found no reachable walkable point (the walker idled instead). */
  noTarget: number;
}

/** Statistics of the `combat` scenario (src/combat-scenario.ts). */
export interface CombatStats {
  fighters: number;
  attacks: { issued: number; accepted: number; rejected: Record<string, number> };
  respawns: { issued: number; accepted: number; rejected: Record<string, number> };
  /** `move_to` of fighters walking towards a mob out of reach. */
  approaches: number;
  /** `spawn.mob_killed` (any killer) and how many of them a fighter dealt. */
  kills: number;
  killsByFighters: number;
  /** `vitals.died` of players / mobs. */
  playerDeaths: number;
  mobDeaths: number;
  /** `combat.attack_resolved` swings (players and mobs). */
  swings: number;
  /** `vitals.respawned` events. */
  respawned: number;
  /** M4: XP / SP of every `progression.xp_gained` (any player). */
  xpGained: number;
  spGained: number;
  /** M4: `progression.leveled_up` events and the highest level reached (players start at 1). */
  levelUps: number;
  highestLevel: number;
}

/** M7: statistics of the `skills` scenario (src/skills-scenario.ts). */
export interface SkillStats {
  /** Fighters per class id (classes with skills, in turn). */
  classes: Record<string, number>;
  /** `skills.use` commands of fighters (the sim answered). */
  issued: number;
  accepted: number;
  /** Refused uses by `CommandResult.reason`. */
  rejected: Record<string, number>;
  /** `skills.used` of players / of mobs by skill id (executions, cast skills at completion). */
  uses: Record<string, number>;
  mobUses: Record<string, number>;
  /** `skills.cast_started`, completed casts and interrupted casts by reason (players and mobs). */
  casts: { started: number; completed: number; interrupted: Record<string, number> };
  /** M4.16: walks into the range of a skill: `skills.approach_started`, `skills.approach_ended` by end. */
  approaches: { started: number; used: number; cancelled: number; refused: number };
  /** `skills.hit` (misses included) and misses, `skills.healed`, `skills.taunted`. */
  hits: number;
  misses: number;
  heals: number;
  taunts: number;
  /** `effects.applied` (new / refreshed), `effects.ticked`, `effects.removed` by reason. */
  effects: {
    applied: number;
    refreshed: number;
    ticks: number;
    removed: Record<string, number>;
  };
  /** `skills.learned` events (skills unlocked by level-ups). */
  learned: number;
}

/** M4.6: statistics of the `steer` scenario (src/steer-scenario.ts). */
export interface SteerStats {
  /** New steering intents (new `seq`, angle or null) the sim answered; `noTarget` stays 0. */
  intents: MoveStats;
  /** Heartbeats (same `seq` again). */
  heartbeats: number;
  /** `movement.steer_ended` of walkers by reason. */
  ended: Record<string, number>;
  /** `steer_ack`s the server model sent (§8.2 rules). */
  acks: number;
  /** `vitals.respawn` commands of dead walkers. */
  respawns: number;
  /** P1: how often a current took somebody along (option `tide` only). */
  rides?: number;
}

/** M4.6: distribution of `SteerPredictor.reconcile().error` (metres) over every comparable ack. */
export interface DesyncSummary {
  count: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
  /** Acks whose error was not exactly 0 (the ±1 step at intent changes, run lock changes). */
  nonZero: number;
  /** Reconciliations whose correction exceeded the snap distance. */
  snaps: number;
  /** One-way latency model: `baseMs` + uniform 0..`jitterMs` per message. */
  latency: { baseMs: number; jitterMs: number };
}

/** M5: statistics of the `loot` scenario (src/loot-scenario.ts). */
export interface LootStats {
  /** `loot.dropped` (any killer). */
  drops: number;
  /** `loot.picked_up` (committed pickups). */
  pickups: number;
  /** M4.10: committed pickups claimed by the automatic pickup (`loot.picked_up.auto`). */
  autoPickups: number;
  /** M4.10: committed pickups of manual claims (commands and approaches). */
  manualPickups: number;
  /** M4.10: fighters that switched the automatic pickup off and loot by hand. */
  manualFighters: number;
  /** `loot.pickup_nearest` commands of fighters and their outcome. */
  pickupRequests: { issued: number; accepted: number; rejected: Record<string, number> };
  /** `loot.pickup_failed` by reason (arrival failures, refused commits). */
  pickupFailures: Record<string, number>;
  /** `loot.removed` by reason. */
  removed: Record<string, number>;
  /** Applied `inventory.committed` of fighters' equip / use / destroy mutations. */
  equips: number;
  uses: number;
  destroys: number;
  /** `spawn.mob_spawned` of `rank: rare` templates. */
  rareSpawns: number;
  /** Every `inventory.committed` and every `inventory.mutation_failed` by reason. */
  commits: number;
  commitFailures: Record<string, number>;
}

/** M6.2: statistics of the `world` scenario (src/world-scenario.ts). */
export interface WorldStats {
  routes: number;
  travellers: number;
  /** `discovery.found` by kind. */
  discoveries: { waystone: number; landmark: number };
  /** `travel.start` of travellers and the outcomes. */
  travels: { issued: number; accepted: number; rejected: Record<string, number> };
  /** `travel.ended` by reason. */
  ended: Record<string, number>;
  /** `travel.respawn_point` by point id, and respawns at the zone spawn. */
  respawnPoints: Record<string, number>;
  respawns: number;
  /** Mean share of living mobs that were dormant (sampled every `sampleEvery` ticks). */
  dormantShare: number;
  /** Highest number of living mobs seen in a sample. */
  mobsAlive: number;
}

/** M6: statistics of the `shop` scenario (src/shop-scenario.ts). */
export interface ShopStats {
  /** NPCs with a shop in the zone, those with customers and those whose shop was opened. */
  shops: number;
  shopsWithCustomers: number;
  shopsOpened: number;
  /** `npc.talked`. */
  talks: number;
  /** Committed trades (`inventory.committed`, also of characters that left) and sold lines. */
  trades: { buy: number; sell: number; buyback: number };
  soldLines: number;
  goldPaid: number;
  goldEarned: number;
  /** `shop.rejected`, `npc.approach_failed` and `npc.closed` by reason. */
  rejected: Record<string, number>;
  approachFailed: Record<string, number>;
  closed: Record<string, number>;
  /** Characters that came back after a disconnect right behind a sale. */
  returns: number;
  equips: number;
  /** Mobs killed by characters, deaths of characters. */
  kills: number;
  deaths: number;
}

/** M6.5: statistics of the `chest` scenario (src/chest-scenario.ts). */
export interface ChestStats {
  accounts: number;
  /** `chest.opened` and how many different keepers did it. */
  opened: number;
  keepers: number;
  /** Committed moves by action, and those with the shared chest. */
  moves: { put: number; take: number; move: number; sort: number };
  shared: { put: number; take: number };
  /** Things (lines) moved between bag and chest, money put in and taken out. */
  lines: number;
  goldIn: number;
  goldOut: number;
  /** Changes a character saw that its sibling made. */
  seenOfSibling: number;
  /** Answers of the database that were lost, and characters that came back after a lost connection. */
  lostAnswers: number;
  /** Moves on a bag that such an answer had left behind. */
  staleBags: number;
  returns: number;
  /** `chest.rejected` by reason. */
  rejected: Record<string, number>;
}

/** M6.1: statistics of the `quests` scenario (src/quest-scenario.ts). */
export interface QuestStats {
  characters: number;
  /** Characters that finished the first chapter, and their minutes from the first login. */
  finished: number;
  minutes: { p50: number; p90: number; max: number };
  /** Quest id → mean minute of its completion after the first login. */
  quests: Record<string, number>;
  accepted: number;
  /** Completions paid (`quests.xp_granted`), contracts among them. */
  completed: number;
  contracts: number;
  /** `quests.ready`. */
  ready: number;
  /** Connections lost right behind a hand-in. */
  drops: number;
  deaths: number;
  kills: number;
  /** Mean kills per finisher that counted for no quest. */
  extraKills: number;
  /** Refused `quests.*` commands, `quests.turn_in_failed` and `quests.use_ended` by reason. */
  rejected: Record<string, number>;
  failed: Record<string, number>;
  useEnds: Record<string, number>;
  problems: string[];
  ticks?: number;
}

/** M5.1: statistics and acceptance problems of the `invasion` scenario (src/invasion-scenario.ts). */
export interface InvasionStats {
  eventId: string;
  outcome: string | null;
  waves: number;
  wavesCleared: number;
  contributors: number;
  eligible: number;
  rewarded: number;
  /** Planned rewards of characters absent at success (held). */
  held: number;
  forfeited: number;
  /** Ticks from the start command to `ended` (0 when it never ended). */
  durationTicks: number;
  /** Characters by role (`warden-0` …) and their final points. */
  points: Record<string, number>;
  leaverLeft: boolean;
  leaverBack: boolean;
  /** Acceptance problems found by `evaluateInvasion` (empty = ok). */
  problems: string[];
}

export interface ScenarioSummary {
  scenario: ScenarioName;
  zoneId?: string;
  /** Outcome of `spawn.populate` for the zone ('ok' or the failure reason; M3.md §8). */
  populate?: string;
  /** Combat statistics (scenarios `combat` and `skills`). */
  combat?: CombatStats;
  /** M7: skill statistics (scenario `skills` only). */
  skills?: SkillStats;
  walkers?: number;
  /** Walkers whose `presence.spawn` succeeded. */
  spawned?: number;
  /** Failed spawns by reason (a scenario failure). */
  spawnFailures?: Record<string, number>;
  /** M4.5: walkers whose `locomotion.set_run {run: true}` was accepted (they run). */
  running?: number;
  /** M4.8: sit commands of the sitters (scenarios `walkers` and `combat`). */
  sits?: SitStats;
  moves?: MoveStats;
  /** M4.6: steering statistics and the measured desync (scenario `steer` only). */
  steer?: SteerStats;
  desync?: DesyncSummary;
  /** M5: loot statistics (scenario `loot` only). */
  loot?: LootStats;
  /** M5.1: invasion statistics and acceptance problems (scenario `invasion` only). */
  invasion?: InvasionStats;
  /** M6.2: world statistics (scenario `world` only, src/world-scenario.ts). */
  world?: WorldStats;
  /** M6: trade statistics (scenario `shop` only, src/shop-scenario.ts). */
  shop?: ShopStats;
  /** M6.1: quest statistics (scenario `quests` only, src/quest-scenario.ts). */
  quests?: QuestStats;
  /** M6.5: chest statistics (scenario `chest` only, src/chest-scenario.ts). */
  chest?: ChestStats;
}

export interface Scenario {
  readonly name: ScenarioName;
  /** M6.5: the content to run on when the scenario changes something of it (default: the given one). */
  readonly content?: ContentBundle;
  /** Invariants of this scenario (fresh instances; add them to the run's invariant list). */
  readonly invariants: readonly Invariant[];
  beforeTick(sim: Simulation, tick: number): void;
  afterTick(sim: Simulation, report: TickReport): void;
  summary(): ScenarioSummary;
  /** M5.1: true when the scenario is finished and the run may stop early (scenario `invasion`). */
  done?(sim: Simulation): boolean;
}

export type MoveVerdict =
  | { status: 'ok' | 'fail'; accepted: number; considered: number }
  | { status: 'skipped'; reason: string };

/**
 * M2.md §8.1: the run fails when fewer than half of the moves were accepted. Moves answered with
 * NOT_IMPLEMENTED_REASON (movement skeleton) do not count; with none left the check is skipped.
 */
export function evaluateMoves(stats: MoveStats): MoveVerdict {
  const notImplemented = stats.rejected[NOT_IMPLEMENTED_REASON] ?? 0;
  const considered = stats.issued - notImplemented;
  if (stats.issued === 0) return { status: 'skipped', reason: 'no moves were issued' };
  if (considered === 0) {
    return {
      status: 'skipped',
      reason: `all ${stats.issued} moves answered "${NOT_IMPLEMENTED_REASON}" (movement module not implemented yet)`,
    };
  }
  return {
    status: stats.accepted * 2 >= considered ? 'ok' : 'fail',
    accepted: stats.accepted,
    considered,
  };
}

/** One line of move statistics for the CLI. */
export function formatMoveStats(stats: MoveStats): string {
  const reasons = Object.entries(stats.rejected)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([reason, count]) => `${reason} ${count}`);
  const rejected = stats.issued - stats.accepted;
  return (
    `moves ${stats.issued}: accepted ${stats.accepted}, rejected ${rejected}` +
    (reasons.length > 0 ? ` (${reasons.join(', ')})` : '') +
    (stats.noTarget > 0 ? `, no target ${stats.noTarget}` : '')
  );
}

const sortedKeys = (record: Readonly<Record<string, unknown>>): string[] =>
  Object.keys(record).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

/** Zone of the walkers scenario: the first zone (id order) with a map, else the first zone. */
export function pickScenarioZone(content: ContentBundle): string {
  const ids = sortedKeys(content.zones);
  const withMap = ids.find((id) => content.zones[id]?.map !== undefined);
  const zoneId = withMap ?? ids[0];
  if (zoneId === undefined) throw new ScenarioError('the content bundle has no zones');
  return zoneId;
}

/** Every scenario fills the zone with its mobs in tick 1 (M3.md §8): `spawn.populate`, actor null. */
export function populateTracker(zoneId: string) {
  let outcome: string | undefined;
  return {
    enqueue(sim: Simulation): void {
      const payload: PopulatePayload = { zoneId };
      sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload });
    },
    observe(report: TickReport): void {
      for (const { command, result } of report.commands) {
        if (command.type !== SPAWN_COMMANDS.populate || command.actor !== null) continue;
        if ((command.payload as PopulatePayload).zoneId !== zoneId) continue;
        outcome = result.ok ? 'ok' : result.reason;
      }
    },
    get outcome(): string | undefined {
      return outcome;
    },
  };
}

/**
 * Invariants of every scenario: M2 movement/AOI, the M3 combat, the M4 progression, the M4.5
 * locomotion, the M4.6 steering, the M4.8 rest, the M7 skill and the M5.1 event ones (mobs use skills in every
 * scenario, the M7 checks are cheap: a few component queries per tick).
 */
export function scenarioInvariants(content: ContentBundle): Invariant[] {
  return [
    ...createMovementInvariants(content),
    ...createCombatInvariants(content),
    ...createProgressionInvariants(content),
    ...createLocomotionInvariants(content),
    ...createSteerInvariants(),
    ...createRestInvariants(),
    ...createSkillInvariants(content),
    // M5.1: invasion mobs and rewards (no-ops while no invasion runs).
    ...createEventInvariants(content),
    ...createTideInvariants(content), // P1
  ];
}

export function createIdleScenario(content: ContentBundle): Scenario {
  const zoneId = Object.keys(content.zones).length > 0 ? pickScenarioZone(content) : undefined;
  const populate = zoneId === undefined ? undefined : populateTracker(zoneId);
  return {
    name: 'idle',
    invariants: scenarioInvariants(content),
    beforeTick(sim, tick) {
      if (tick === 1) populate?.enqueue(sim);
    },
    afterTick(_sim, report) {
      populate?.observe(report);
    },
    summary: () => {
      const summary: ScenarioSummary = { scenario: 'idle' };
      if (zoneId !== undefined) summary.zoneId = zoneId;
      if (populate?.outcome !== undefined) summary.populate = populate.outcome;
      return summary;
    },
  };
}

export interface WalkersOptions {
  content: ContentBundle;
  /** Run seed; the scenario PRNG uses `seed ^ SCENARIO_SEED_SALT`. */
  seed: number;
  walkers?: number;
  radiusM?: number;
  idleMaxTicks?: number;
  /** M4.15 (ADR 0048), scenario `walkers`: targets anywhere in the zone (long walks). */
  far?: boolean;
  /** M4.15, scenario `steer`: staff super mode with this speed factor (`gm.super`); 1 = off. */
  superFactor?: number;
  /** P1, scenario `steer`: everybody walks about on the shoals, and the run begins with this part of the tide. */
  tide?: TidePhase;
  /** D2, scenario `walkers`: so many of them have a companion with them (companion-scenario.ts). */
  companions?: number;
}

/** Hooks of the combat and loot scenarios into the walkers scenario (internal). */
export interface WalkerHooks {
  /** Walkers for which this returns true never get random walk targets (fighters). */
  noWalk?: (index: number) => boolean;
  /** M4.5: walkers that send `locomotion.set_run {run: true}` in tick 2 (default: even index). */
  run?: (index: number) => boolean;
  /** M4.8: walkers that sit down at their idle pauses (default: `isSitter`). */
  sit?: (index: number) => boolean;
  /** M7: class of walker `index` (undefined = the default: the first class by id). */
  classOf?: (index: number) => string | undefined;
  /** Start position override for walker `index` (undefined = default pick). */
  start?: (
    index: number,
    pick: () => { x: number; z: number; heading: number } | null,
  ) => { x: number; z: number; heading: number } | null | undefined;
  /** M5: spawn inventory of walker `index` (undefined = empty, the pre-M5 behaviour). */
  inventory?: (index: number, classId: string) => SpawnInventory | undefined;
}

interface Walker {
  readonly characterId: string;
  /** Next tick in which the walker may pick a new target. */
  idleUntil: number;
  /** True after an accepted move until the walker is seen standing again. */
  walking: boolean;
  seq: number;
}

/** Uniform random point in the disc of `radius` around (cx, cz) (rejection sampling, no trig). */
function randomPointInDisc(rng: Rng, cx: number, cz: number, radius: number) {
  for (;;) {
    const dx = rng.float(-radius, radius);
    const dz = rng.float(-radius, radius);
    if (dx * dx + dz * dz <= radius * radius)
      return { x: cx + dx, z: cz + dz, d2: dx * dx + dz * dz };
  }
}

export function createWalkersScenario(options: WalkersOptions, hooks: WalkerHooks = {}): Scenario {
  const { content } = options;
  const count = options.walkers ?? WALKER_DEFAULTS.walkers;
  const radius = options.radiusM ?? WALKER_DEFAULTS.radiusM;
  const idleMax = options.idleMaxTicks ?? WALKER_DEFAULTS.idleMaxTicks;
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new ScenarioError(`walkers must be a non-negative integer, got ${count}`);
  }

  const zoneId = pickScenarioZone(content);
  const zone = content.zones[zoneId];
  const classId = sortedKeys(content.classes)[0];
  if (!zone) throw new ScenarioError(`unknown zone ${zoneId}`);
  if (classId === undefined) throw new ScenarioError('the content bundle has no classes');

  const grid: ScenarioGrid = scenarioGrid(content, zoneId);
  // Targets and start positions come from the part of the map connected to the spawn point, so
  // walkers are not dropped into pockets they can never leave.
  const reachable = reachableFrom(grid, zone.spawn_point.x, zone.spawn_point.z);
  const isReachable = (x: number, z: number): boolean => {
    const index = cellIndexAt(grid, x, z);
    return index >= 0 && reachable[index] === 1;
  };

  const rng = createRng(options.seed ^ SCENARIO_SEED_SALT);
  const populate = populateTracker(zoneId);
  const walkers: Walker[] = Array.from({ length: count }, (_, i) => ({
    characterId: `walker-${i}`,
    idleUntil: 2 + rng.int(0, idleMax),
    walking: false,
    seq: 0,
  }));
  const byCharacter = new Map(walkers.map((w) => [w.characterId, w]));
  /** Walkers with a move_to queued for the next step, by entity (resolved in afterTick). */
  const pending = new Map<EntityId, Walker>();
  const stats: MoveStats = { issued: 0, accepted: 0, rejected: {}, noTarget: 0 };
  const spawnFailures: Record<string, number> = {};
  let spawned = 0;
  let running = 0;
  const runs = hooks.run ?? ((index: number): boolean => index % 2 === 0);
  const sitters = hooks.sit ?? isSitter;
  const sits: SitStats = { issued: 0, accepted: 0, rejected: {}, stoodUp: {}, moveHeld: 0 };
  /** Sitter entities with a `rest.sit` queued for the next step (resolved in afterTick). */
  const pendingSits = new Set<EntityId>();
  /** Entities that ever sent `rest.sit` (their stand-ups are counted). */
  const sitterEntities = new Set<EntityId>();

  /** A random reachable walkable point within `radius` of (x, z), or null. */
  const pickTarget = (x: number, z: number): { x: number; z: number } | null => {
    if (options.far === true) return pickStart();
    const minD2 = WALKER_DEFAULTS.minTargetDistanceM ** 2;
    for (let attempt = 0; attempt < WALKER_DEFAULTS.targetAttempts; attempt++) {
      const p = randomPointInDisc(rng, x, z, radius);
      if (p.d2 >= minD2 && isReachable(p.x, p.z)) return { x: p.x, z: p.z };
    }
    return null;
  };

  /** Random reachable start position anywhere in the zone (rejection sampling), or null. */
  const pickStart = (): { x: number; z: number; heading: number } | null => {
    for (let attempt = 0; attempt < 256; attempt++) {
      const x = rng.float(0, grid.width);
      const z = rng.float(0, grid.depth);
      if (isReachable(x, z)) return { x, z, heading: 0 };
    }
    return null;
  };

  const idle = (walker: Walker, tick: number): void => {
    walker.walking = false;
    walker.idleUntil = tick + rng.int(0, idleMax);
  };

  return {
    name: 'walkers',
    invariants: scenarioInvariants(content),

    beforeTick(sim, tick) {
      if (tick === 1) {
        populate.enqueue(sim);
        // Walker 0 uses the zone spawn point (saved position null), the others random spots.
        walkers.forEach((walker, i) => {
          const custom = hooks.start?.(i, pickStart);
          const walkerClass = hooks.classOf?.(i) ?? classId;
          const inventory = hooks.inventory?.(i, walkerClass);
          const payload: SpawnPayload = {
            characterId: walker.characterId,
            name: walker.characterId,
            classId: walkerClass,
            zoneId,
            position: custom !== undefined ? custom : i === 0 ? null : pickStart(),
            ...(inventory ? { inventory } : {}),
          };
          sim.enqueue({ type: PRESENCE_COMMANDS.spawn, actor: null, payload });
        });
        return;
      }
      if (tick === 2) {
        // M4.5: runners switch running on once; the intent stays on for the whole run.
        for (const [index, walker] of walkers.entries()) {
          if (!runs(index)) continue;
          const entity = findPlayerEntity(sim.world, walker.characterId);
          if (entity === undefined) continue;
          const payload: SetRunPayload = { run: true };
          sim.enqueue({ type: LOCOMOTION_COMMANDS.setRun, actor: entity, payload });
        }
      }
      for (const [index, walker] of walkers.entries()) {
        if (hooks.noWalk?.(index)) continue;
        const entity = findPlayerEntity(sim.world, walker.characterId);
        if (entity === undefined) continue;
        if (sim.world.has(entity, Dead)) {
          // Killed by a mob (M3): ask for the respawn after the usual idle pause, never walk.
          walker.walking = false;
          if (tick < walker.idleUntil) continue;
          const payload: RespawnPayload = {};
          sim.enqueue({ type: VITALS_COMMANDS.respawn, actor: entity, payload });
          idle(walker, tick);
          continue;
        }
        if (walker.walking) {
          if (isMoving(sim.world, entity)) continue;
          idle(walker, tick); // arrived (or the move was trivial)
          if (sitters(index)) {
            // M4.8: rest through the idle pause; M4.9: stands up itself before the next move_to.
            const payload: SitPayload = { sit: true };
            sim.enqueue({ type: REST_COMMANDS.sit, actor: entity, payload });
            pendingSits.add(entity);
            sitterEntities.add(entity);
          }
          continue;
        }
        if (tick < walker.idleUntil) continue;
        const { x, z } = sim.world.require(entity, Position);
        const target = pickTarget(x, z);
        if (!target) {
          stats.noTarget++;
          idle(walker, tick);
          continue;
        }
        // M4.9 (stand up first): a seated walker stands up in the same tick, before its move.
        if (isSitting(sim.world, entity)) {
          const stand: SitPayload = { sit: false };
          sim.enqueue({ type: REST_COMMANDS.sit, actor: entity, payload: stand });
        }
        walker.seq = (walker.seq + 1) >>> 0;
        const payload: MoveToPayload = { x: target.x, z: target.z, seq: walker.seq };
        sim.enqueue({ type: MOVEMENT_COMMANDS.moveTo, actor: entity, payload });
        pending.set(entity, walker);
      }
    },

    afterTick(_sim, report) {
      populate.observe(report);
      for (const { command, result } of report.commands) {
        if (command.type === PRESENCE_COMMANDS.spawn) {
          const { characterId } = command.payload as SpawnPayload;
          if (!byCharacter.has(characterId)) continue;
          if (result.ok) spawned++;
          else spawnFailures[result.reason] = (spawnFailures[result.reason] ?? 0) + 1;
          continue;
        }
        if (command.type === LOCOMOTION_COMMANDS.setRun) {
          if (result.ok) running++;
          continue;
        }
        if (command.type === REST_COMMANDS.sit) {
          if (command.actor === null || !pendingSits.delete(command.actor)) continue;
          sits.issued++;
          if (result.ok) sits.accepted++;
          else sits.rejected[result.reason] = (sits.rejected[result.reason] ?? 0) + 1;
          continue;
        }
        if (command.type !== MOVEMENT_COMMANDS.moveTo || command.actor === null) continue;
        const walker = pending.get(command.actor);
        if (!walker) continue;
        pending.delete(command.actor);
        stats.issued++;
        if (result.ok) {
          stats.accepted++;
          walker.walking = true;
        } else {
          stats.rejected[result.reason] = (stats.rejected[result.reason] ?? 0) + 1;
          if (result.reason === MOVEMENT_ERRORS.held) sits.moveHeld++;
          idle(walker, report.tick);
        }
      }
      for (const event of report.events) {
        if (event.type !== 'rest.sit_changed' || event.payload.sitting) continue;
        if (!sitterEntities.has(event.payload.entity)) continue;
        const { reason } = event.payload;
        sits.stoodUp[reason] = (sits.stoodUp[reason] ?? 0) + 1;
      }
    },

    summary: () => {
      const summary: ScenarioSummary = {
        scenario: 'walkers',
        zoneId,
        walkers: count,
        spawned,
        spawnFailures: { ...spawnFailures },
        running,
        sits: { ...sits, rejected: { ...sits.rejected }, stoodUp: { ...sits.stoodUp } },
        moves: { ...stats, rejected: { ...stats.rejected } },
      };
      if (populate.outcome !== undefined) summary.populate = populate.outcome;
      return summary;
    },
  };
}
