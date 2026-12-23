/**
 * Walk decisions of one bot (docs/milestones/M2.md §8.2) as a pure state machine driven by the
 * bot's timer: idle → (pick a target, send move_to) → awaiting the answer → walking (after `path`)
 * → idle again after arrival; a `move_rejected` or a missing answer also ends in idle. Time comes
 * in as `nowMs`, randomness through `Random`, so it is unit-testable without a server.
 */
import type { PathMessage } from '@ronnage/protocol';
import type { Point, Random } from './nav';

export const WALK_TIMING = {
  /** Idle pause after arriving or a rejection: uniform in [min, max] ms (M2.md §8.2: 1-4 s). */
  idleMinMs: 1_000,
  idleMaxMs: 4_000,
  /** No `path` / `move_rejected` within this time: count as unanswered and idle again. */
  answerTimeoutMs: 5_000,
  /** Walking ends at the latest this long after the expected arrival (lost `moving` updates). */
  arrivalGraceMs: 3_000,
} as const;

export interface OwnState {
  x: number;
  z: number;
  moving: boolean;
}

export interface MoveRequest {
  x: number;
  z: number;
  seq: number;
  /** M4.5: present (true) for running bots. */
  run?: boolean;
}

export interface WalkCounters {
  /** `move_to` messages sent. */
  sent: number;
  /** `path` answers to this bot's current request. */
  paths: number;
  /** M4.2: of those, paths cut to `max_path_length_m` (`partial: true`, a long detour). */
  partial: number;
  /** `move_rejected` by reason (M4.2: `detour` = path longer than `max_detour_path_length_m`). */
  rejected: Record<string, number>;
  /** Requests without an answer within answerTimeoutMs. */
  unanswered: number;
  /** M4.15 (ADR 0048): of `paths`, long walks (`path.route`). */
  routes: number;
  /** M4.15: next legs received (`path.extended`). */
  legs: number;
  /** M4.15: long walks the server gave up (`route_ended`) by reason. */
  routeEnded: Record<string, number>;
  /** M4.15: long walks that reached their destination. */
  routesArrived: number;
  /** M4.15: long walks that stood still before their destination without any reason. */
  routesStuck: number;
}

export function emptyWalkCounters(): WalkCounters {
  return {
    sent: 0,
    paths: 0,
    partial: 0,
    rejected: {},
    unanswered: 0,
    routes: 0,
    legs: 0,
    routeEnded: {},
    routesArrived: 0,
    routesStuck: 0,
  };
}

/** M4.15: a long walk that ends this near its destination has arrived (position quantisation). */
const ROUTE_ARRIVED_M = 1;

type Phase =
  | { kind: 'idle'; untilMs: number }
  | { kind: 'awaiting'; seq: number; sentMs: number }
  | { kind: 'walking'; etaMs: number; sawMoving: boolean; seq: number; goal?: Point };

/** Polyline length of flattened `[x0, z0, x1, z1, …]` points. */
export function pathLength(points: readonly number[]): number {
  let length = 0;
  for (let i = 2; i + 1 < points.length; i += 2) {
    const dx = (points[i] as number) - (points[i - 2] as number);
    const dz = (points[i + 1] as number) - (points[i - 1] as number);
    length += Math.sqrt(dx * dx + dz * dz);
  }
  return length;
}

/** Expected walking time of a path (ms); M4.15: of the whole long walk. */
function walkMs(message: PathMessage): number {
  const metres = message.route?.remainingM ?? pathLength(message.points);
  return message.speed > 0 ? (metres / message.speed) * 1000 : 0;
}

export class WalkController {
  readonly counters: WalkCounters = emptyWalkCounters();
  private phase: Phase;
  private seq = 0;

  constructor(
    private readonly random: Random,
    private readonly pickTarget: (from: Point) => Point,
    startMs: number,
  ) {
    this.phase = { kind: 'idle', untilMs: startMs + this.idleDelay() };
  }

  get state(): Phase['kind'] {
    return this.phase.kind;
  }

  private idleDelay(): number {
    const { idleMinMs, idleMaxMs } = WALK_TIMING;
    return idleMinMs + Math.floor(this.random() * (idleMaxMs - idleMinMs + 1));
  }

  private toIdle(nowMs: number): void {
    this.phase = { kind: 'idle', untilMs: nowMs + this.idleDelay() };
  }

  /**
   * Called by the bot's timer with its own player as seen in the state (undefined until it is
   * visible). Returns the `move_to` to send now, if any.
   */
  tick(nowMs: number, own: OwnState | undefined): MoveRequest | null {
    const phase = this.phase;
    if (phase.kind === 'awaiting') {
      if (nowMs - phase.sentMs >= WALK_TIMING.answerTimeoutMs) {
        this.counters.unanswered++;
        this.toIdle(nowMs);
      }
      return null;
    }
    if (phase.kind === 'walking') {
      if (own?.moving) phase.sawMoving = true;
      const stopped = own !== undefined && !own.moving;
      if (
        (stopped && (phase.sawMoving || nowMs >= phase.etaMs)) ||
        nowMs >= phase.etaMs + WALK_TIMING.arrivalGraceMs
      ) {
        if (phase.goal && own) {
          const left = Math.hypot(phase.goal.x - own.x, phase.goal.z - own.z);
          if (left <= ROUTE_ARRIVED_M) this.counters.routesArrived++;
          else this.counters.routesStuck++;
        }
        this.toIdle(nowMs);
      }
      return null;
    }
    if (own === undefined || own.moving || nowMs < phase.untilMs) return null;
    const target = this.pickTarget({ x: own.x, z: own.z });
    this.seq = (this.seq + 1) >>> 0;
    this.counters.sent++;
    this.phase = { kind: 'awaiting', seq: this.seq, sentMs: nowMs };
    return { x: target.x, z: target.z, seq: this.seq };
  }

  /** The server planned a path; answers to superseded requests are ignored. */
  onPath(nowMs: number, message: PathMessage): void {
    const phase = this.phase;
    if (message.extended === true) this.counters.legs++;
    // M4.5: a re-timed path (walk/run switch, combat lockout) is not an answer to a request, and
    // neither is the next leg of a long walk (M4.15); both move the expected arrival.
    if (message.retimed === true || message.extended === true) {
      if (phase.kind === 'walking' && message.seq === phase.seq) {
        phase.etaMs = nowMs + walkMs(message);
      }
      return;
    }
    if (phase.kind !== 'awaiting' || message.seq !== phase.seq) return;
    this.counters.paths++;
    if (message.partial === true) this.counters.partial++;
    this.phase = {
      kind: 'walking',
      etaMs: nowMs + walkMs(message),
      sawMoving: false,
      seq: message.seq,
    };
    if (message.route) {
      this.counters.routes++;
      this.phase.goal = { x: message.route.x, z: message.route.z };
    }
  }

  /** M4.15: the server gave up the rest of the long walk; the bot stops at the end of its leg. */
  onRouteEnded(reason: string): void {
    this.counters.routeEnded[reason] = (this.counters.routeEnded[reason] ?? 0) + 1;
    this.forgetGoal();
  }

  /** M4.15: the bot itself or its death ended the walk: standing still is expected now. */
  forgetGoal(): void {
    if (this.phase.kind === 'walking') delete this.phase.goal;
  }

  /** The server refused the current request (counted by reason, also for a stale seq). */
  onRejected(nowMs: number, seq: number, reason: string): void {
    this.counters.rejected[reason] = (this.counters.rejected[reason] ?? 0) + 1;
    const phase = this.phase;
    if (phase.kind === 'awaiting' && seq === phase.seq) this.toIdle(nowMs);
  }
}
