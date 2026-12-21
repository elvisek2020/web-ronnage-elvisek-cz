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
}

type Phase =
  | { kind: 'idle'; untilMs: number }
  | { kind: 'awaiting'; seq: number; sentMs: number }
  | { kind: 'walking'; etaMs: number; sawMoving: boolean };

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

export class WalkController {
  readonly counters: WalkCounters = { sent: 0, paths: 0, partial: 0, rejected: {}, unanswered: 0 };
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
    // M4.5: a re-timed path (walk/run switch, combat lockout) is not an answer to a request.
    if (message.retimed === true) return;
    if (phase.kind !== 'awaiting' || message.seq !== phase.seq) return;
    this.counters.paths++;
    if (message.partial === true) this.counters.partial++;
    const durationMs = message.speed > 0 ? (pathLength(message.points) / message.speed) * 1000 : 0;
    this.phase = { kind: 'walking', etaMs: nowMs + durationMs, sawMoving: false };
  }

  /** The server refused the current request (counted by reason, also for a stale seq). */
  onRejected(nowMs: number, seq: number, reason: string): void {
    this.counters.rejected[reason] = (this.counters.rejected[reason] ?? 0) + 1;
    const phase = this.phase;
    if (phase.kind === 'awaiting' && seq === phase.seq) this.toIdle(nowMs);
  }
}
