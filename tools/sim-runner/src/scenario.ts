/**
 * sim-runner scenarios (docs/milestones/M2.md §8.1). Pure and deterministic like the sim: time is
 * the tick number and randomness comes from a scenario PRNG seeded from the run seed, separate
 * from the simulation's own Rng (so the scenario never shifts the sim's random stream).
 *
 * - `idle`: no commands; only the invariants run (the M0/M1 behaviour).
 * - `walkers`: N players spawn through `presence.spawn` in tick 1 and keep walking to random
 *   walkable targets with `movement.move_to`, which exercises movement + AOI on the real map.
 *   M4.5: every walker with an even index sends `locomotion.set_run {run: true}` once in tick 2
 *   and runs from then on.
 * - `combat` (M3.md §8, src/combat-scenario.ts): walkers of which every 2nd fights mobs (M4.5:
 *   the fighters run too, so combat locks them).
 * - `steer` (M4.6, docs/milestones/M4.6.md §9.1, src/steer-scenario.ts): walkers steer with
 *   `movement.steer` through a simulated network, and a client `SteerPredictor` per walker
 *   measures the prediction desync.
 * Every scenario enqueues `spawn.populate` for its zone in tick 1 (mobs + AI run in all of them).
 */
import type { ContentBundle } from '@ronnage/content-schema';
import {
  createRng,
  Dead,
  findPlayerEntity,
  isMoving,
  LOCOMOTION_COMMANDS,
  MOVEMENT_COMMANDS,
  Position,
  PRESENCE_COMMANDS,
  SPAWN_COMMANDS,
  VITALS_COMMANDS,
  type EntityId,
  type MoveToPayload,
  type PopulatePayload,
  type RespawnPayload,
  type Rng,
  type SetRunPayload,
  type Simulation,
  type SpawnPayload,
  type TickReport,
} from '@ronnage/sim';
import type { Invariant } from './index';
import {
  createCombatInvariants,
  createLocomotionInvariants,
  createMovementInvariants,
  createProgressionInvariants,
  createSteerInvariants,
} from './invariants';
import { cellIndexAt, reachableFrom, ScenarioError, scenarioGrid, type ScenarioGrid } from './nav';

export const SCENARIOS = ['idle', 'walkers', 'combat', 'steer'] as const;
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

export interface ScenarioSummary {
  scenario: ScenarioName;
  zoneId?: string;
  /** Outcome of `spawn.populate` for the zone ('ok' or the failure reason; M3.md §8). */
  populate?: string;
  /** Combat statistics (scenario `combat` only). */
  combat?: CombatStats;
  walkers?: number;
  /** Walkers whose `presence.spawn` succeeded. */
  spawned?: number;
  /** Failed spawns by reason (a scenario failure). */
  spawnFailures?: Record<string, number>;
  /** M4.5: walkers whose `locomotion.set_run {run: true}` was accepted (they run). */
  running?: number;
  moves?: MoveStats;
  /** M4.6: steering statistics and the measured desync (scenario `steer` only). */
  steer?: SteerStats;
  desync?: DesyncSummary;
}

export interface Scenario {
  readonly name: ScenarioName;
  /** Invariants of this scenario (fresh instances; add them to the run's invariant list). */
  readonly invariants: readonly Invariant[];
  beforeTick(sim: Simulation, tick: number): void;
  afterTick(sim: Simulation, report: TickReport): void;
  summary(): ScenarioSummary;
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
 * Invariants of every scenario: M2 movement/AOI, the M3 combat, the M4 progression and the M4.5
 * locomotion ones.
 */
export function scenarioInvariants(content: ContentBundle): Invariant[] {
  return [
    ...createMovementInvariants(content),
    ...createCombatInvariants(content),
    ...createProgressionInvariants(content),
    ...createLocomotionInvariants(content),
    ...createSteerInvariants(),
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
}

/** Hooks of the combat scenario into the walkers scenario (internal). */
interface WalkerHooks {
  /** Walkers for which this returns true never get random walk targets (fighters). */
  noWalk?: (index: number) => boolean;
  /** M4.5: walkers that send `locomotion.set_run {run: true}` in tick 2 (default: even index). */
  run?: (index: number) => boolean;
  /** Start position override for walker `index` (undefined = default pick). */
  start?: (
    index: number,
    pick: () => { x: number; z: number; heading: number } | null,
  ) => { x: number; z: number; heading: number } | null | undefined;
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

  /** A random reachable walkable point within `radius` of (x, z), or null. */
  const pickTarget = (x: number, z: number): { x: number; z: number } | null => {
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
          const payload: SpawnPayload = {
            characterId: walker.characterId,
            name: walker.characterId,
            classId,
            zoneId,
            position: custom !== undefined ? custom : i === 0 ? null : pickStart(),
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
          idle(walker, report.tick);
        }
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
        moves: { ...stats, rejected: { ...stats.rejected } },
      };
      if (populate.outcome !== undefined) summary.populate = populate.outcome;
      return summary;
    },
  };
}
