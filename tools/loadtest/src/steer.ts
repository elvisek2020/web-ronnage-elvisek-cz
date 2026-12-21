/**
 * Steering bots (docs/milestones/M4.6.md §9.2, ADR 0022): which bots steer (`--steer <share>`),
 * the steering decisions of one bot as a pure state machine (random angle held 1-4 s, pause
 * 0.5-2 s, heartbeat every `STEER_HEARTBEAT_MS`), the wall assertion on the zone's collision grid
 * and the speed check of consecutive `steer_ack`s. Time comes in as `nowMs`, randomness through
 * `Random`, so everything here is unit-testable without a server.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import {
  STEER_ANGLE_STEPS,
  STEER_HEARTBEAT_MS,
  type SteerAckMessage,
  type SteerMessage,
} from '@ronnage/protocol';
import {
  type CollisionGrid,
  collisionGridFromRuns,
  isUnitWalkable,
  openCollisionGrid,
  STEER_UNITS_PER_M,
  toSteerUnits,
} from '@ronnage/shared';
import { BundleZoneError, type Random } from './nav';
import { isRunningBot } from './run';

export const STEER_TIMING = {
  /** A random angle is held uniformly 1-4 s (M4.6.md §9.2). */
  holdMinMs: 1_000,
  holdMaxMs: 4_000,
  /** Then the bot stands (`angle: null`) for 0.5-2 s. */
  pauseMinMs: 500,
  pauseMaxMs: 2_000,
  /** Repeats the current intent this often while it has an angle (protocol constant). */
  heartbeatMs: STEER_HEARTBEAT_MS,
  /** How often a steering bot decides (and samples its position for the wall assertion). */
  tickMs: 100,
} as const;

/**
 * A sampled state position may lie this far from a walkable cell: covers the 16-bit state
 * quantisation (≈ 1.6 cm) of a position on a wall face. Acks are checked exactly.
 */
export const WALL_TOLERANCE_M = 0.05;

/** Slack of the ack speed check per step: rounding of the step length in 1/1024 m units. */
export const STEER_SPEED_SLACK_UNITS = 2;

/** At most this many wall violations are described in the summary. */
const MAX_EXAMPLES = 5;

/**
 * Whether bot `index` steers with share `share`: the even spread of `--run` applied to pairs of
 * bots (share 0.5 = bots 2, 3, 6, 7, …), so with `--run 0.5` half of the steering bots run and
 * half of the clicking bots run instead of both flags picking the same bots.
 */
export function isSteeringBot(index: number, share: number): boolean {
  return isRunningBot(Math.floor(index / 2), share);
}

export interface SteerCounters {
  /** New intents with an angle. */
  intents: number;
  /** Heartbeats (repeats of the current intent). */
  heartbeats: number;
  /** `angle: null` intents (pauses, fights, death). */
  releases: number;
  /** `steer_ack` messages received. */
  acks: number;
  /** Intents the server ended, by reason (`released` are the bot's own pauses). */
  ended: Record<string, number>;
  /** `move_rejected` answers to `steer`, by reason (`immobile` while dead). */
  rejected: Record<string, number>;
  /** Positions inside (or more than WALL_TOLERANCE_M away from) a walkable cell. */
  wallViolations: number;
  /** Up to MAX_EXAMPLES descriptions of wall violations. */
  wallExamples: string[];
  /** Consecutive acks whose average step was faster than the bot's speed (+ slack). */
  tooFast: number;
  /** Fastest average step speed seen in the acks (m/s). */
  maxSpeedMps: number;
  /**
   * Ack intervals slower than half the bot's speed: the bot pushed against a wall or slid along
   * it (shows that the wall assertion met walls; a combat lockout also slows running bots).
   */
  slowed: number;
  /**
   * Prediction errors (m): distance between the bot's own `SteerPredictor` (the browser client's
   * prediction code, ADR 0022 §4) and every comparable `steer_ack` (`reconcile().error`).
   */
  desyncErrors: number[];
  /** Reconciliations whose correction exceeded `STEER_SNAP_M` (the client would snap). */
  desyncSnaps: number;
}

/** Percentiles of the prediction errors over all steering bots (m; null without samples). */
export interface SteerDesyncStats {
  compared: number;
  p50: number | null;
  p95: number | null;
  p99: number | null;
  max: number | null;
  /** Share (0..1) of comparisons with an error above 1 mm. */
  nonZero: number;
  snaps: number;
}

/** Default `--max-desync-m`: README acceptance of M4.6 (p95 below 0.5 m). */
export const DEFAULT_MAX_DESYNC_M = 0.5;

/** Nearest-rank percentile of an ascending list (`q` in 0..1); null for an empty list. Pure. */
export function percentileOf(sorted: readonly number[], q: number): number | null {
  if (sorted.length === 0) return null;
  const rank = Math.min(sorted.length, Math.max(1, Math.ceil(q * sorted.length)));
  return sorted[rank - 1] as number;
}

/** Summary statistics of prediction errors. Pure. */
export function desyncStats(errors: readonly number[], snaps: number): SteerDesyncStats {
  const sorted = [...errors].sort((a, b) => a - b);
  return {
    compared: sorted.length,
    p50: percentileOf(sorted, 0.5),
    p95: percentileOf(sorted, 0.95),
    p99: percentileOf(sorted, 0.99),
    max: sorted.length === 0 ? null : (sorted[sorted.length - 1] as number),
    nonZero: sorted.length === 0 ? 0 : sorted.filter((e) => e > 0.001).length / sorted.length,
    snaps,
  };
}

export function emptySteerCounters(): SteerCounters {
  return {
    intents: 0,
    heartbeats: 0,
    releases: 0,
    acks: 0,
    ended: {},
    rejected: {},
    wallViolations: 0,
    wallExamples: [],
    tooFast: 0,
    maxSpeedMps: 0,
    slowed: 0,
    desyncErrors: [],
    desyncSnaps: 0,
  };
}

/** Adds `from` into `into` (summary). */
export function addSteerCounters(into: SteerCounters, from: SteerCounters): void {
  into.intents += from.intents;
  into.heartbeats += from.heartbeats;
  into.releases += from.releases;
  into.acks += from.acks;
  for (const [key, value] of Object.entries(from.ended)) {
    into.ended[key] = (into.ended[key] ?? 0) + value;
  }
  for (const [key, value] of Object.entries(from.rejected)) {
    into.rejected[key] = (into.rejected[key] ?? 0) + value;
  }
  into.wallViolations += from.wallViolations;
  for (const example of from.wallExamples) {
    if (into.wallExamples.length >= MAX_EXAMPLES) break;
    into.wallExamples.push(example);
  }
  into.tooFast += from.tooFast;
  into.maxSpeedMps = Math.max(into.maxSpeedMps, from.maxSpeedMps);
  into.slowed += from.slowed;
  for (const error of from.desyncErrors) into.desyncErrors.push(error);
  into.desyncSnaps += from.desyncSnaps;
}

/** Collision grid of `zoneId` from the bundle (a zone without a map is fully walkable). */
export function collisionGridFor(content: ContentBundle, zoneId: string): CollisionGrid {
  const zone = Object.hasOwn(content.zones, zoneId) ? content.zones[zoneId] : undefined;
  if (!zone) {
    throw new BundleZoneError(
      `zone ${zoneId} is not in the content bundle (rebuild it: pnpm content:build)`,
    );
  }
  if (zone.map === undefined) return openCollisionGrid(zone.size.width, zone.size.depth);
  const map = Object.hasOwn(content.maps, zone.map) ? content.maps[zone.map] : undefined;
  if (!map) throw new BundleZoneError(`zone ${zoneId} references the missing map ${zone.map}`);
  const { cols, rows, cell_size_m: cellSize, blocked_runs: runs } = map.nav;
  return collisionGridFromRuns(cols, rows, cellSize, runs);
}

/**
 * Whether a sampled position is a wall violation: no walkable cell within `toleranceM` (a square
 * around the point; its corners and centre hit every cell the square touches, cells being far
 * larger than the tolerance). `toleranceM` 0 = the exact cell of the point.
 */
export function isWallViolation(
  grid: CollisionGrid,
  x: number,
  z: number,
  toleranceM: number = WALL_TOLERANCE_M,
): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return true;
  const probes =
    toleranceM > 0
      ? [
          [x, z],
          [x - toleranceM, z - toleranceM],
          [x + toleranceM, z - toleranceM],
          [x - toleranceM, z + toleranceM],
          [x + toleranceM, z + toleranceM],
        ]
      : [[x, z]];
  return !probes.some(([px, pz]) =>
    isUnitWalkable(grid, toSteerUnits(px as number), toSteerUnits(pz as number)),
  );
}

/**
 * Average speed (m/s) between two acks of the same intent, null when they do not belong together
 * (other seq, no new steps, an inactive earlier ack). Pure.
 */
export function ackSpeedMps(
  before: SteerAckMessage | undefined,
  ack: SteerAckMessage,
  tickMs: number,
): number | null {
  if (!before || before.seq !== ack.seq || !before.active) return null;
  const steps = ack.steps - before.steps;
  if (steps <= 0 || !(tickMs > 0)) return null;
  const distance = Math.hypot(ack.x - before.x, ack.z - before.z);
  return distance / ((steps * tickMs) / 1000);
}

/** Speed limit of the ack check: `speedMps` plus STEER_SPEED_SLACK_UNITS per tick. Pure. */
export function steerSpeedLimit(speedMps: number, tickMs: number): number {
  return speedMps + STEER_SPEED_SLACK_UNITS / STEER_UNITS_PER_M / (tickMs / 1000);
}

type Phase =
  | { kind: 'pause'; untilMs: number }
  | { kind: 'hold'; untilMs: number; message: SteerMessage; lastSentMs: number };

/**
 * Steering decisions of one bot. `tick` returns the `steer` message to send now (or null): a new
 * random angle after a pause, heartbeats while holding it, `angle: null` when the hold ends or the
 * bot is `blocked` (dead or fighting). An intent the server ended (ack with `active: false`) or
 * refused (`move_rejected`) ends the hold early.
 */
export class SteerController {
  readonly counters: SteerCounters = emptySteerCounters();
  private phase: Phase;
  private seq = 0;
  private lastAck: SteerAckMessage | undefined;

  constructor(
    private readonly random: Random,
    startMs: number,
    /** Running bots put `run: true` on every new intent (like `move_to.run`). */
    private readonly run: boolean,
  ) {
    this.phase = { kind: 'pause', untilMs: startMs + this.between(0, STEER_TIMING.pauseMaxMs) };
  }

  get state(): Phase['kind'] {
    return this.phase.kind;
  }

  /** `seq` of the current hold (undefined while pausing). */
  get currentSeq(): number | undefined {
    return this.phase.kind === 'hold' ? this.phase.message.seq : undefined;
  }

  private between(min: number, max: number): number {
    return min + this.random() * (max - min);
  }

  private nextSeq(): number {
    this.seq = (this.seq + 1) >>> 0;
    return this.seq;
  }

  private pause(nowMs: number): void {
    this.phase = {
      kind: 'pause',
      untilMs: nowMs + this.between(STEER_TIMING.pauseMinMs, STEER_TIMING.pauseMaxMs),
    };
  }

  private release(nowMs: number): SteerMessage {
    this.pause(nowMs);
    this.counters.releases++;
    return { angle: null, seq: this.nextSeq() };
  }

  tick(nowMs: number, blocked: boolean): SteerMessage | null {
    const phase = this.phase;
    if (phase.kind === 'hold') {
      if (blocked || nowMs >= phase.untilMs) return this.release(nowMs);
      if (nowMs - phase.lastSentMs < STEER_TIMING.heartbeatMs) return null;
      phase.lastSentMs = nowMs;
      this.counters.heartbeats++;
      return phase.message;
    }
    if (blocked || nowMs < phase.untilMs) return null;
    const angle = Math.min(STEER_ANGLE_STEPS - 1, Math.floor(this.random() * STEER_ANGLE_STEPS));
    const message: SteerMessage = this.run
      ? { angle, seq: this.nextSeq(), run: true }
      : { angle, seq: this.nextSeq() };
    this.phase = {
      kind: 'hold',
      untilMs: nowMs + this.between(STEER_TIMING.holdMinMs, STEER_TIMING.holdMaxMs),
      message,
      lastSentMs: nowMs,
    };
    this.counters.intents++;
    return message;
  }

  /**
   * Counts a `steer_ack`: the average speed since the previous ack of the same intent against
   * `speedLimitMps` (`steerSpeedLimit`) and half of `speedMps` (returned, null when not
   * comparable). An inactive ack of the held intent ends the hold.
   */
  onAck(
    nowMs: number,
    ack: SteerAckMessage,
    tickMs: number,
    speedLimitMps: number = Number.POSITIVE_INFINITY,
    speedMps = 0,
  ): number | null {
    this.counters.acks++;
    const speed = ackSpeedMps(this.lastAck, ack, tickMs);
    this.lastAck = ack;
    if (speed !== null) {
      this.counters.maxSpeedMps = Math.max(this.counters.maxSpeedMps, speed);
      if (speed > speedLimitMps) this.counters.tooFast++;
      if (speed < speedMps / 2) this.counters.slowed++;
    }
    if (!ack.active) {
      const reason = ack.ended ?? 'unknown';
      this.counters.ended[reason] = (this.counters.ended[reason] ?? 0) + 1;
      if (this.currentSeq === ack.seq) this.pause(nowMs);
    }
    return speed;
  }

  /** Counts a `move_rejected` of a `steer`; a refusal of the held intent ends the hold. */
  onRejected(nowMs: number, seq: number, reason: string): void {
    this.counters.rejected[reason] = (this.counters.rejected[reason] ?? 0) + 1;
    if (this.currentSeq === seq) this.pause(nowMs);
  }

  /** Records the outcome of one reconciliation of the bot's prediction with a `steer_ack`. */
  recordReconcile(error: number | null, snapped: boolean): void {
    if (error !== null && Number.isFinite(error)) this.counters.desyncErrors.push(error);
    if (snapped) this.counters.desyncSnaps++;
  }

  /** Records a wall violation (`where` = what was checked, e.g. `state` or `ack`). */
  recordWallViolation(where: string, x: number, z: number): void {
    this.counters.wallViolations++;
    if (this.counters.wallExamples.length < MAX_EXAMPLES) {
      this.counters.wallExamples.push(`${where} (${x.toFixed(3)}, ${z.toFixed(3)})`);
    }
  }
}
