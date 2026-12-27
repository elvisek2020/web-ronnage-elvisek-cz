/**
 * sim-runner scenario `steer` (M4.6, docs/milestones/M4.6.md §9.1, ADR 0022).
 *
 * Walkers spawn like in `walkers` (walker 0 on the zone spawn point, the others on random spots
 * connected to it) and steer with the sim command `movement.steer`: a random angle held 5–30
 * client steps, sometimes `null` for 0–10 steps, heartbeats every 200 ms, one intent in 20 skips
 * its heartbeats for 8 steps (the server lets it expire), every 2nd walker runs. Dead walkers
 * (aggressive mobs) ask for `vitals.respawn` after a pause.
 *
 * Desync harness: every walker has a deterministic event-time client model, so the run measures
 * the client prediction exactly as the browser does it, without wall clocks:
 *
 * - the client renders frames every `FRAME_MS` from its own phase and decides on the client step
 *   grid (`tickMs` from its own phase); before every event it calls `SteerPredictor.advance(dt)`;
 * - uplink and downlink messages take `latency.baseMs` + uniform 0..`latency.jitterMs` ms each
 *   (separate PRNG stream), in order (TCP: an arrival never overtakes the previous one);
 * - a message that arrives in ((n−1)·tickMs, n·tickMs] is enqueued for sim tick n (the server
 *   enqueues messages for the next step);
 * - after every tick the server model sends `steer_ack` by the rules of §8.2 (reimplemented here
 *   from `steerStateOf`, the room adapter is not involved) and `run_state` on change;
 * - the client reconciles each ack (`SteerPredictor.reconcile`) and collects every non-null
 *   `error`. The summary reports count, p50, p95 and max; the CLI fails above `--max-desync-m`.
 *
 * P1 (`tide`): everybody walks about on the shoals from the beginning of one part of the tide on. The client slows its predicted steps where it thinks the
 * water stands: from its own layer of the map and a clock that is as late as the quickest message (`npc/server-clock.ts`). Whoever is carried away is put
 * where the state says; how a ride is drawn is proved in the client (`render/self-motion-ride.test.ts`).
 *
 * Pure and deterministic like the other scenarios: scenario and network randomness come from
 * PRNGs seeded from the run seed, never from the simulation's own Rng.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import {
  collisionGridFromRuns,
  composeSpeedMps,
  floodedKindAt,
  openCollisionGrid,
  STEER_ANGLE_STEPS,
  SteerPredictor,
  tideAt,
  tideKindAt,
  wadeStepOf,
  wadingSpeedMps,
  type CollisionGrid,
  type TidePhase,
} from '@ronnage/shared';
import {
  createRng,
  findPlayerEntity,
  GM_COMMANDS,
  grantXp,
  LOCOMOTION_COMMANDS,
  MovePath,
  MOVEMENT_COMMANDS,
  NPC_WALK_COMMANDS,
  Position,
  PRESENCE_COMMANDS,
  runStateOf,
  steerStateOf,
  tideGroundFor,
  VITALS_COMMANDS,
  type Command,
  type EntityId,
  type RespawnPayload,
  type Rng,
  type SetRunPayload,
  type Simulation,
  type SpawnPayload,
  type SteerPayload,
  type SteerState,
  type SuperPayload,
  type TickReport,
} from '@ronnage/sim';
import { contextOf } from '@ronnage/sim/testing';
import { cellIndexAt, reachableFrom, ScenarioError, scenarioGrid } from './nav';
import { hourOf } from './tide-hour';
import {
  pickScenarioZone,
  populateTracker,
  SCENARIO_SEED_SALT,
  scenarioInvariants,
  WALKER_DEFAULTS,
  type DesyncSummary,
  type Scenario,
  type ScenarioSummary,
  type SteerStats,
} from './scenario';

/** Defaults of the `steer` scenario (M4.6.md §9.1). */
export const STEER_DEFAULTS = {
  walkers: WALKER_DEFAULTS.walkers,
  /** An angle is held for holdMinSteps..holdMaxSteps client steps. */
  holdMinSteps: 5,
  holdMaxSteps: 30,
  /** After a hold the walker stands (`angle: null`) with this probability… */
  standChance: 0.3,
  /** …for 0..standMaxSteps client steps. */
  standMaxSteps: 10,
  /** Heartbeat period (protocol `STEER_HEARTBEAT_MS`). */
  heartbeatMs: 200,
  /** Probability that a new intent skips its heartbeats (expiry test)… */
  skipChance: 1 / 20,
  /** …for this many client steps (longer than `balance.movement.steer_timeout_s`). */
  skipSteps: 8,
  /** Pause before a dead walker asks for the respawn: 0..respawnMaxSteps client steps. */
  respawnMaxSteps: 30,
  /** One-way latency: 75 ms ± 0–20 ms each way ≈ 150 ms RTT (README acceptance). */
  latency: { baseMs: 75, jitterMs: 20 },
  /** Client frame period (ms), ~60 fps. */
  frameMs: 16,
  /** The CLI fails when the desync p95 reaches this (metres). */
  maxDesyncM: 0.5,
} as const;

/** `steer_ack` cadence while active (protocol `STEER_ACK_INTERVAL_TICKS`, §8.2). */
export const STEER_ACK_INTERVAL_TICKS = 2;

/** Mixed into the run seed for the network latency PRNG (independent of the walker decisions). */
export const STEER_NET_SEED_SALT = 0x2f6b_95a3;

export interface SteerScenarioOptions {
  content: ContentBundle;
  seed: number;
  walkers?: number;
  /** One-way latency model (default `STEER_DEFAULTS.latency`). */
  latency?: { baseMs: number; jitterMs: number };
  /** M4.15: every walker uses the staff super mode with this speed factor (default 1 = off). */
  superFactor?: number;
  /** P1: on the shoals, from the beginning of this part of the tide on. */
  tide?: TidePhase;
  /** … or so many seconds later (default 0). */
  tideIntoS?: number;
  /** Level of the walkers (default that of a new character); it says how fast they wade. */
  level?: number;
  /** P2: everybody reaches the next level in this tick, in the middle of a step; the client hears of it as late as of everything else. */
  levelUpTick?: number;
}

/** The parts of a `steer_ack` (protocol `SteerAckMessage`). */
export interface SteerAck {
  seq: number;
  steps: number;
  tick: number;
  x: number;
  z: number;
  active: boolean;
  ended?: SteerState['ended'];
}

/** What the server last sent to the owner (`Binding.steerSent`, §8.2). */
export interface SteerSent {
  seq: number;
  steps: number;
  active: boolean;
}

/**
 * §8.2 decision, reimplemented from the spec: send after (a) the first tick in which a new intent
 * was applied or ended/refused, (b) every `STEER_ACK_INTERVAL_TICKS` steps while active, (c) the
 * tick in which the current intent ended.
 */
export function shouldSendSteerAck(sent: SteerSent | null, state: SteerState | null): boolean {
  if (!state) return false;
  if (sent === null || sent.seq !== state.seq) return state.steps > 0 || !state.active;
  if (state.active) return state.steps - sent.steps >= STEER_ACK_INTERVAL_TICKS;
  return sent.active;
}

/** Nearest-rank percentile of an ascending list (`q` in 0..1); NaN for an empty list. */
export function percentile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return Number.NaN;
  const rank = Math.min(sorted.length, Math.max(1, Math.ceil(q * sorted.length)));
  return sorted[rank - 1] as number;
}

/** Desync summary of a list of errors (metres). */
export function summarizeDesync(
  errors: readonly number[],
  snaps: number,
  latency: { baseMs: number; jitterMs: number },
): DesyncSummary {
  const sorted = [...errors].sort((a, b) => a - b);
  return {
    count: sorted.length,
    p50: percentile(sorted, 0.5),
    p95: percentile(sorted, 0.95),
    p99: percentile(sorted, 0.99),
    max: sorted.length > 0 ? (sorted[sorted.length - 1] as number) : Number.NaN,
    nonZero: sorted.filter((error) => error > 0).length,
    snaps,
    latency: { ...latency },
  };
}

/** Collision grid of a zone exactly as the client build module gives it (§7.3). */
export function clientCollisionGrid(content: ContentBundle, zoneId: string): CollisionGrid {
  const zone = content.zones[zoneId];
  if (!zone) throw new ScenarioError(`unknown zone ${zoneId}`);
  if (zone.map === undefined) return openCollisionGrid(zone.size.width, zone.size.depth);
  const map = content.maps[zone.map];
  if (!map) throw new ScenarioError(`zone ${zoneId} references the missing map ${zone.map}`);
  const { cols, rows, cell_size_m: cellSize, blocked_runs: runs } = map.nav;
  return collisionGridFromRuns(cols, rows, cellSize, runs);
}

type Downlink =
  | { type: 'spawned'; x: number; z: number }
  | { type: 'ack'; ack: SteerAck }
  | { type: 'run_state'; run: boolean; locked: boolean }
  | { type: 'level'; level: number }
  | { type: 'carried'; x: number; z: number; ends: boolean }
  | { type: 'died' }
  | { type: 'respawned'; x: number; z: number };

interface InFlight<T> {
  arriveMs: number;
  payload: T;
}

interface SteerWalker {
  readonly index: number;
  readonly characterId: string;
  readonly runs: boolean;
  entity: EntityId | undefined;
  // --- client model ---
  predictor: SteerPredictor | null;
  /** The client knows its character (after `spawned`) and believes it alive. */
  known: boolean;
  alive: boolean;
  /** Shared seq counter (move_to/stop/attack/steer). */
  seq: number;
  /** Angle of the current intent, null = standing. */
  angle: number | null;
  lastSendMs: number;
  holdUntilMs: number;
  skipUntilMs: number;
  /** Run intent the client sent (`steer.run`) and the latest `run_state.locked`. */
  runIntent: boolean;
  locked: boolean;
  /** What the last `progress` said. */
  level: number;
  respawnAtMs: number | null;
  nextFrameMs: number;
  /** Client step phase as a fraction of a tick (decisions are not aligned with server ticks). */
  readonly decisionPhase: number;
  nextDecisionMs: number;
  lastAdvanceMs: number;
  // --- network ---
  uplink: InFlight<Command>[];
  downlink: InFlight<Downlink>[];
  lastUpArriveMs: number;
  lastDownArriveMs: number;
  // --- server model ---
  steerSent: SteerSent | null;
  runSent: { run: boolean; locked: boolean } | null;
  /** Last seq the sim saw for this walker (heartbeat vs new intent). */
  serverSeq: number | null;
  /** P1: the server said in its last tick that a current carries it. */
  carried: boolean;
}

const bump = (record: Record<string, number>, key: string): void => {
  record[key] = (record[key] ?? 0) + 1;
};

export interface SteerScenario extends Scenario {
  /** Every collected `reconcile().error` (metres), in collection order (tests). */
  readonly errors: readonly number[];
}

export function createSteerScenario(options: SteerScenarioOptions): SteerScenario {
  const { content } = options;
  const count = options.walkers ?? STEER_DEFAULTS.walkers;
  const latency = options.latency ?? STEER_DEFAULTS.latency;
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new ScenarioError(`walkers must be a non-negative integer, got ${count}`);
  }
  const zoneId = pickScenarioZone(content);
  const zone = content.zones[zoneId];
  const classId = Object.keys(content.classes).sort()[0];
  if (!zone) throw new ScenarioError(`unknown zone ${zoneId}`);
  if (classId === undefined) throw new ScenarioError('the content bundle has no classes');

  const grid = scenarioGrid(content, zoneId);
  const reachable = reachableFrom(grid, zone.spawn_point.x, zone.spawn_point.z);
  const isReachable = (x: number, z: number): boolean => {
    const index = cellIndexAt(grid, x, z);
    return index >= 0 && reachable[index] === 1;
  };
  const collision = clientCollisionGrid(content, zoneId);
  const baseSpeed = content.balance.movement.player_speed_mps;
  const runFactor = content.balance.movement.run_factor;

  const rng: Rng = createRng(options.seed ^ SCENARIO_SEED_SALT);
  const net: Rng = createRng(options.seed ^ SCENARIO_SEED_SALT ^ STEER_NET_SEED_SALT);
  const populate = populateTracker(zoneId);

  // P1: the sea as the server and as the client knows it.
  const sea = options.tide ? zone.tide : undefined;
  const shoals = sea ? tideGroundFor(content, zoneId) : null;
  const tideRules = content.balance.tide;
  if (options.tide && (!sea || !shoals || !tideRules)) {
    throw new ScenarioError(`zone ${zoneId} has no tide`);
  }
  const startMs = sea && options.tide ? hourOf(sea, options.tide, options.tideIntoS) : 0;
  const level = options.level ?? 1;
  /** The time a client event happens at; the server says its time in tick 1, the client hears it `baseMs` later. */
  let clientNowMs = 0;
  const speedInWater = (own: SteerWalker, x: number, z: number, dryMps: number): number => {
    if (!sea || !shoals || !tideRules) return dryMps;
    const now = tideAt(sea, startMs + clientNowMs - tickMs - latency.baseMs);
    const step =
      floodedKindAt(shoals, now, x, z) === 'none'
        ? null
        : wadeStepOf(own.level, tideRules.step_mps, baseSpeed);
    return wadingSpeedMps(dryMps, { walkMps: baseSpeed, runFactor, effects: 1 }, step);
  };

  const pickStart = (): { x: number; z: number; heading: number } | null => {
    if (shoals) {
      const { bounds, cellSize } = shoals;
      for (let attempt = 0; attempt < 4096; attempt++) {
        const x = rng.float(bounds.c0 * cellSize, bounds.c1 * cellSize);
        const z = rng.float(bounds.r0 * cellSize, bounds.r1 * cellSize);
        if (tideKindAt(shoals, x, z) !== 'none' && isReachable(x, z)) return { x, z, heading: 0 };
      }
      return null;
    }
    for (let attempt = 0; attempt < 256; attempt++) {
      const x = rng.float(0, grid.width);
      const z = rng.float(0, grid.depth);
      if (isReachable(x, z)) return { x, z, heading: 0 };
    }
    return null;
  };

  const walkers: SteerWalker[] = Array.from({ length: count }, (_, index) => {
    const frameOffset = rng.int(0, STEER_DEFAULTS.frameMs - 1);
    return {
      index,
      characterId: `steerer-${index}`,
      runs: index % 2 === 0,
      entity: undefined,
      predictor: null,
      known: false,
      alive: false,
      seq: 0,
      angle: null,
      lastSendMs: 0,
      holdUntilMs: 0,
      skipUntilMs: 0,
      runIntent: false,
      locked: false,
      level,
      respawnAtMs: null,
      nextFrameMs: frameOffset,
      decisionPhase: rng.next(),
      nextDecisionMs: Number.POSITIVE_INFINITY,
      lastAdvanceMs: 0,
      uplink: [],
      downlink: [],
      lastUpArriveMs: 0,
      lastDownArriveMs: 0,
      steerSent: null,
      runSent: null,
      serverSeq: null,
      carried: false,
    };
  });
  const byEntity = new Map<EntityId, SteerWalker>();

  const stats: SteerStats = {
    intents: { issued: 0, accepted: 0, rejected: {}, noTarget: 0 },
    heartbeats: 0,
    ended: {},
    acks: 0,
    respawns: 0,
  };
  const spawnFailures: Record<string, number> = {};
  let spawned = 0;
  let running = 0;
  const errors: number[] = [];
  let snaps = 0;
  let tickMs = 100;
  let rides = 0;

  const randomAngle = (): number => rng.int(0, STEER_ANGLE_STEPS - 1);
  const oneWay = (): number => latency.baseMs + net.int(0, latency.jitterMs);

  const sendUp = (walker: SteerWalker, nowMs: number, command: Command): void => {
    const arriveMs = Math.max(walker.lastUpArriveMs, nowMs + oneWay());
    walker.lastUpArriveMs = arriveMs;
    walker.uplink.push({ arriveMs, payload: command });
  };

  const sendDown = (walker: SteerWalker, nowMs: number, payload: Downlink): void => {
    const arriveMs = Math.max(walker.lastDownArriveMs, nowMs + oneWay());
    walker.lastDownArriveMs = arriveMs;
    walker.downlink.push({ arriveMs, payload });
  };

  /** The client's exact speed double: `composeSpeedMps` (run factor while running unlocked, M4.15 gm). */
  const superFactor = options.superFactor ?? 1;
  const clientSpeed = (walker: SteerWalker): number =>
    composeSpeedMps(baseSpeed, {
      gm: superFactor,
      locomotion: walker.runIntent && !walker.locked ? runFactor : 1,
    });

  /** A new intent (new seq): steer message (+ run the first time for runners), predictor intent. */
  const newIntent = (walker: SteerWalker, nowMs: number, angle: number | null): void => {
    const entity = walker.entity;
    if (entity === undefined) return;
    walker.seq = (walker.seq + 1) >>> 0;
    walker.angle = angle;
    walker.lastSendMs = nowMs;
    if (angle !== null && walker.runs && !walker.runIntent) {
      // `steer {run: true}` → the room enqueues locomotion.set_run first (§8.1).
      walker.runIntent = true;
      const run: SetRunPayload = { run: true };
      sendUp(walker, nowMs, { type: LOCOMOTION_COMMANDS.setRun, actor: entity, payload: run });
    }
    const payload: SteerPayload = { angle, seq: walker.seq };
    sendUp(walker, nowMs, { type: MOVEMENT_COMMANDS.steer, actor: entity, payload });
    walker.predictor?.setIntent(walker.seq, angle, clientSpeed(walker));
    if (angle === null) {
      walker.holdUntilMs = nowMs + rng.int(0, STEER_DEFAULTS.standMaxSteps) * tickMs;
      walker.skipUntilMs = 0;
    } else {
      walker.holdUntilMs =
        nowMs + rng.int(STEER_DEFAULTS.holdMinSteps, STEER_DEFAULTS.holdMaxSteps) * tickMs;
      walker.skipUntilMs = rng.chance(STEER_DEFAULTS.skipChance)
        ? nowMs + STEER_DEFAULTS.skipSteps * tickMs
        : 0;
    }
  };

  const heartbeat = (walker: SteerWalker, nowMs: number): void => {
    if (walker.entity === undefined || walker.angle === null) return;
    walker.lastSendMs = nowMs;
    const payload: SteerPayload = { angle: walker.angle, seq: walker.seq };
    sendUp(walker, nowMs, { type: MOVEMENT_COMMANDS.steer, actor: walker.entity, payload });
  };

  /** Client decision on its step grid. */
  const decide = (walker: SteerWalker, nowMs: number): void => {
    if (!walker.known || walker.entity === undefined) return;
    if (!walker.alive) {
      if (walker.respawnAtMs !== null && nowMs >= walker.respawnAtMs) {
        walker.respawnAtMs = null;
        const payload: RespawnPayload = {};
        sendUp(walker, nowMs, { type: VITALS_COMMANDS.respawn, actor: walker.entity, payload });
      }
      return;
    }
    if (walker.angle === null) {
      if (nowMs >= walker.holdUntilMs) newIntent(walker, nowMs, randomAngle());
      return;
    }
    if (nowMs >= walker.holdUntilMs) {
      if (rng.chance(STEER_DEFAULTS.standChance)) newIntent(walker, nowMs, null);
      else newIntent(walker, nowMs, randomAngle());
      return;
    }
    if (nowMs >= walker.skipUntilMs && nowMs - walker.lastSendMs >= STEER_DEFAULTS.heartbeatMs) {
      heartbeat(walker, nowMs);
    }
  };

  const receive = (walker: SteerWalker, nowMs: number, message: Downlink): void => {
    switch (message.type) {
      case 'spawned':
        walker.predictor = new SteerPredictor({
          ...{ grid: collision, tickMs },
          ...(shoals ? { speedAt: (x, z, mps) => speedInWater(walker, x, z, mps) } : {}),
        });
        walker.predictor.reset(message.x, message.z);
        walker.known = true;
        walker.alive = true;
        walker.holdUntilMs = nowMs;
        walker.nextDecisionMs = nowMs + Math.round(walker.decisionPhase * tickMs);
        return;
      case 'run_state':
        walker.locked = message.locked;
        walker.predictor?.setSpeed(clientSpeed(walker));
        return;
      case 'level':
        walker.level = message.level;
        return;
      case 'carried':
        walker.predictor?.reset(message.x, message.z);
        walker.angle = null;
        walker.holdUntilMs = message.ends ? nowMs : Number.POSITIVE_INFINITY;
        return;
      case 'died':
        walker.alive = false;
        // The client disables the controller and releases the keys once (§7.4).
        if (walker.angle !== null) newIntent(walker, nowMs, null);
        walker.respawnAtMs = nowMs + rng.int(0, STEER_DEFAULTS.respawnMaxSteps) * tickMs;
        return;
      case 'respawned':
        walker.predictor?.reset(message.x, message.z);
        walker.alive = true;
        walker.angle = null;
        walker.holdUntilMs = nowMs + rng.int(0, STEER_DEFAULTS.standMaxSteps) * tickMs;
        return;
      case 'ack': {
        const result = walker.predictor?.reconcile(message.ack);
        if (result) {
          if (result.error !== null) errors.push(result.error);
          if (result.snapped) snaps++;
        }
        // The app restarts an expired intent while the keys are still held (§7.5).
        const { ack } = message;
        if (
          !ack.active &&
          ack.ended === 'expired' &&
          ack.seq === walker.seq &&
          walker.angle !== null &&
          walker.alive
        ) {
          newIntent(walker, nowMs, walker.angle);
        }
        return;
      }
    }
  };

  /** Runs the client timeline of one walker up to `untilMs` (frames, decisions, arrivals). */
  const runClient = (walker: SteerWalker, untilMs: number): void => {
    for (;;) {
      const arrival = walker.downlink[0];
      const frameAt = walker.nextFrameMs;
      const arrivalAt = arrival ? arrival.arriveMs : Number.POSITIVE_INFINITY;
      const at = Math.min(frameAt, arrivalAt);
      if (at > untilMs) return;
      clientNowMs = at;
      if (walker.predictor && at > walker.lastAdvanceMs) {
        walker.predictor.advance(at - walker.lastAdvanceMs);
      }
      walker.lastAdvanceMs = Math.max(walker.lastAdvanceMs, at);
      if (arrival && arrivalAt <= frameAt) {
        walker.downlink.shift();
        receive(walker, at, arrival.payload);
        continue;
      }
      walker.nextFrameMs += STEER_DEFAULTS.frameMs;
      if (at >= walker.nextDecisionMs) {
        while (walker.nextDecisionMs <= at) walker.nextDecisionMs += tickMs;
        decide(walker, at);
      }
    }
  };

  /** Server model after a tick: §8.2 acks, run_state on change, death and respawn notices. */
  const serverAfterTick = (sim: Simulation, report: TickReport): void => {
    const nowMs = report.tick * tickMs;
    for (const event of report.events) {
      if (event.type === 'progression.leveled_up') {
        const walker = byEntity.get(event.payload.entity);
        if (walker) sendDown(walker, nowMs, { type: 'level', level: event.payload.level });
      } else if (event.type === 'vitals.died') {
        const walker = byEntity.get(event.payload.entity);
        if (walker) sendDown(walker, nowMs, { type: 'died' });
      } else if (event.type === 'vitals.respawned') {
        const walker = byEntity.get(event.payload.entity);
        if (walker) {
          walker.steerSent = null;
          sendDown(walker, nowMs, { type: 'respawned', x: event.payload.x, z: event.payload.z });
        }
      } else if (event.type === 'movement.steer_ended') {
        if (byEntity.has(event.payload.entity)) bump(stats.ended, event.payload.reason);
      }
    }
    for (const walker of walkers) {
      const entity = walker.entity;
      if (entity === undefined || !sim.world.exists(entity)) continue;
      const isCarried = shoals !== null && sim.world.get(entity, MovePath)?.ride === true;
      if (isCarried || walker.carried) {
        const { x, z } = sim.world.require(entity, Position);
        if (isCarried && !walker.carried) rides++;
        walker.carried = isCarried;
        sendDown(walker, nowMs, { type: 'carried', x, z, ends: !isCarried });
      }
      const state = steerStateOf(sim.world, entity);
      if (state && shouldSendSteerAck(walker.steerSent, state)) {
        const { x, z } = sim.world.require(entity, Position);
        const ack: SteerAck = {
          seq: state.seq,
          steps: state.steps,
          tick: report.tick,
          x,
          z,
          active: state.active,
        };
        if (!state.active && state.ended !== undefined) ack.ended = state.ended;
        walker.steerSent = { seq: state.seq, steps: state.steps, active: state.active };
        stats.acks++;
        sendDown(walker, nowMs, { type: 'ack', ack });
      }
      const run = runStateOf(sim.world, sim.clock.nowMs, entity);
      if (run) {
        const next = { run: run.run, locked: run.locked };
        const sent = walker.runSent;
        if (!sent || sent.run !== next.run || sent.locked !== next.locked) {
          walker.runSent = next;
          sendDown(walker, nowMs, { type: 'run_state', ...next });
        }
      }
    }
  };

  const countCommands = (report: TickReport): void => {
    for (const { command, result } of report.commands) {
      if (command.type === PRESENCE_COMMANDS.spawn) {
        const { characterId } = command.payload as SpawnPayload;
        if (!walkers.some((w) => w.characterId === characterId)) continue;
        if (result.ok) spawned++;
        else bump(spawnFailures, result.reason);
        continue;
      }
      if (command.actor === null) continue;
      const walker = byEntity.get(command.actor);
      if (!walker) continue;
      if (command.type === LOCOMOTION_COMMANDS.setRun) {
        if (result.ok) running++;
      } else if (command.type === VITALS_COMMANDS.respawn) {
        stats.respawns++;
      } else if (command.type === MOVEMENT_COMMANDS.steer) {
        const { seq } = command.payload as SteerPayload;
        if (walker.serverSeq === seq) {
          stats.heartbeats++;
          continue;
        }
        walker.serverSeq = seq;
        stats.intents.issued++;
        if (result.ok) stats.intents.accepted++;
        else bump(stats.intents.rejected, result.reason);
      }
    }
  };

  return {
    name: 'steer',
    invariants: scenarioInvariants(content),
    errors,

    beforeTick(sim, tick) {
      tickMs = sim.tickMs;
      if (tick === 1) {
        populate.enqueue(sim);
        if (shoals) {
          const payload = { epochMs: startMs };
          sim.enqueue({ type: NPC_WALK_COMMANDS.worldClock, actor: null, payload });
        }
        walkers.forEach((walker, i) => {
          const payload: SpawnPayload = {
            characterId: walker.characterId,
            name: walker.characterId,
            classId,
            zoneId,
            position: i === 0 && !shoals ? null : pickStart(),
            ...(options.level === undefined ? {} : { progress: { level, xp: 0, sp: 0 } }),
          };
          sim.enqueue({ type: PRESENCE_COMMANDS.spawn, actor: null, payload });
        });
        return;
      }
      if (tick === options.levelUpTick) {
        const toNext = content.balance.progression.xp_to_next[level - 1] ?? 0;
        for (const entity of byEntity.keys()) grantXp(contextOf(sim), entity, toNext, 0, null);
      }
      const horizon = tick * tickMs;
      for (const walker of walkers) {
        runClient(walker, horizon);
        while (
          walker.uplink.length > 0 &&
          (walker.uplink[0] as InFlight<Command>).arriveMs <= horizon
        ) {
          sim.enqueue((walker.uplink.shift() as InFlight<Command>).payload);
        }
      }
    },

    afterTick(sim, report) {
      populate.observe(report);
      if (report.tick === 1) {
        for (const walker of walkers) {
          const entity = findPlayerEntity(sim.world, walker.characterId);
          if (entity === undefined) continue;
          walker.entity = entity;
          byEntity.set(entity, walker);
          const { x, z } = sim.world.require(entity, Position);
          sendDown(walker, report.tick * tickMs, { type: 'spawned', x, z });
          if (superFactor !== 1) {
            // The room enqueues it with actor null after its role check and audit.
            const payload: SuperPayload = {
              entity,
              speedFactor: superFactor,
              health: false,
              oneHit: false,
            };
            sim.enqueue({ type: GM_COMMANDS.super, actor: null, payload });
          }
        }
      }
      countCommands(report);
      serverAfterTick(sim, report);
    },

    summary(): ScenarioSummary {
      const summary: ScenarioSummary = {
        scenario: 'steer',
        zoneId,
        walkers: count,
        spawned,
        spawnFailures: { ...spawnFailures },
        running,
        steer: {
          ...stats,
          intents: { ...stats.intents, rejected: { ...stats.intents.rejected } },
          ended: { ...stats.ended },
          ...(shoals ? { rides } : {}),
        },
        desync: summarizeDesync(errors, snaps, latency),
      };
      if (populate.outcome !== undefined) summary.populate = populate.outcome;
      return summary;
    },
  };
}

const fmtM = (value: number): string => (Number.isFinite(value) ? value.toFixed(3) : 'n/a');

/** One line of steering statistics for the CLI. */
export function formatSteerStats(stats: SteerStats): string {
  const list = (record: Readonly<Record<string, number>>): string =>
    Object.keys(record)
      .sort()
      .map((key) => `${key} ${record[key]}`)
      .join(', ');
  const rejected = list(stats.intents.rejected);
  return (
    `intents ${stats.intents.issued}: accepted ${stats.intents.accepted}` +
    (rejected ? ` (rejected: ${rejected})` : '') +
    `, heartbeats ${stats.heartbeats}, ended {${list(stats.ended)}}, acks ${stats.acks}` +
    `, respawns ${stats.respawns}` +
    (stats.rides === undefined ? '' : `, carried ${stats.rides}`)
  );
}

const nonZeroShare = (desync: DesyncSummary): string =>
  desync.count === 0 ? 'n/a' : `${((100 * desync.nonZero) / desync.count).toFixed(1)} %`;

/** One line of the desync summary for the CLI. */
export function formatDesync(desync: DesyncSummary, maxDesyncM: number): string {
  const { baseMs, jitterMs } = desync.latency;
  return (
    `desync over ${desync.count} acks (one way ${baseMs} ms + 0-${jitterMs} ms): ` +
    `p50 ${fmtM(desync.p50)} m, p95 ${fmtM(desync.p95)} m, p99 ${fmtM(desync.p99)} m, ` +
    `max ${fmtM(desync.max)} m, non-zero ${nonZeroShare(desync)}, snaps ${desync.snaps} ` +
    `(limit p95 < ${maxDesyncM} m)`
  );
}

export type DesyncVerdict = { ok: true } | { ok: false; reason: string };

/** The run fails without any comparable ack or with p95 at or above the limit. */
export function evaluateDesync(desync: DesyncSummary, maxDesyncM: number): DesyncVerdict {
  if (desync.count === 0)
    return { ok: false, reason: 'no comparable steer_ack (nothing measured)' };
  if (!(desync.p95 < maxDesyncM)) {
    return { ok: false, reason: `desync p95 ${fmtM(desync.p95)} m >= ${maxDesyncM} m` };
  }
  return { ok: true };
}
