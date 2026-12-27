/**
 * Displayed position of the own character (PRD §3, M2 §7.3, ADR 0012 §5). The server stays
 * authoritative; this only decides where to draw the figure between its updates:
 *
 * - `follow`: walk along the server path from the displayed position (projected onto the path,
 *   any sideways offset fades out) at the path speed;
 * - `idle`: stand.
 *
 * There is no straight-line prediction after a click (it walked through water while the server
 * routed over the bridge, M4.2): `intend` only records the newest intent as *pending*; the figure
 * keeps doing what it did (a running path goes on, the server keeps walking it until it plans the
 * new one) and starts the new route when the server's `path` for that intent arrives. A pending
 * intent without answer is dropped after `PENDING_TIMEOUT_S`.
 *
 * Every frame the displayed position is compared with the latest authoritative position `a`
 * (server `x`/`z`, ~RTT/2 + up to one patch old). While following, the figure may lead `a` along
 * the path by up to `speed * FOLLOW_LEAD_S`; outside that band, or when idle and off by more than
 * `IDLE_TOLERANCE_M`, it blends towards `a` (+ the allowed lead) with `smoothingFactor(dt, 8)`.
 * An error above `SNAP_ERROR_M` snaps. Pure: no DOM, no clocks (dt is passed in).
 *
 * M4.6 (docs/milestones/M4.6.md §7.6, ADR 0022 §4–5): mode `steer` for the movement keys. The
 * figure is predicted at once by a `SteerPredictor` (fixed local steps of one server tick with the
 * shared `stepWithCollision` against the zone's collision grid, the same code as the server) and
 * reconciled with every `steer_ack` (rebase on the server position, replay of the later steps). A
 * reconciliation never jumps: the shift of the predicted head goes into a visual offset that decays
 * with `RECONCILE_RATE` (an offset above `SNAP_ERROR_M` snaps). State samples are ignored while
 * steering, except a guard: no ack for `STEER_GUARD_ACK_S` and drawn more than `STEER_GUARD_M`
 * from the server position = snap to it and stand. After a `null` intent (keys released) the figure stands in steer mode until that
 * intent's ack arrives (then `idle`) or `STEER_STAND_TIMEOUT_S` passes. Without a collision grid
 * (not loaded yet) steering is not predicted: the figure blends to the server position (`idle`).
 *
 * M4.15 (docs/milestones/M4.15.md §6.3, §7.2, ADR 0048): `extend` takes the next leg of a long walk
 * without a stop, and the jump thresholds grow with the speed (`errorLimitM`): at the 27 m/s of the
 * staff super mode the server position is several metres behind the drawn one all the time.
 *
 * P1 (docs/milestones/T1.md §7.2, ADR 0095): `ride` follows the points of a `path.ride` whatever its `seq`: a current carries the character, nobody asked
 * for it. A stick that points along it is swallowed like on the server (`isAlongFlow`), beyond that the figure steps off at once. The two look at the
 * stick at different moments, so beside a bend they may disagree; the next `steer_ack` tells: a step where none was predicted ends the drawn ride, an
 * intent the server swallowed brings it back. `setStepSpeed` makes predicted steps slower where water stands.
 */
import {
  isAlongFlow,
  SteerPredictor,
  type CollisionGrid,
  type SteerAckSample,
  type SteerReconcileResult,
} from '@ronnage/shared';
import type { Pose } from './interpolation';
import { Polyline, type GroundPoint } from './polyline';
import { smoothingFactor } from './smoothing';

/** How long an intent waits for its `path` / `move_rejected` before it is dropped (s). */
export const PENDING_TIMEOUT_S = 2;
/** How far (in seconds of walking) the figure may run ahead of the server along the path. */
export const FOLLOW_LEAD_S = 0.35;
/** Blend rate towards the authoritative position (1/s). */
export const RECONCILE_RATE = 8;
/** Beyond this error (m) the figure jumps to the server position. */
export const SNAP_ERROR_M = 3;
/** Seconds of movement a correction may span before it becomes a jump (`errorLimitM`). */
export const ERROR_LIMIT_S = 0.35;
/** Idle figures closer than this (m) to the server position are left alone. */
export const IDLE_TOLERANCE_M = 0.05;
/** Displayed speed (m/s) above which the figure counts as walking (walk animation). */
const WALKING_SPEED_MPS = 0.6;
/** Distance (m) at which the end of a path counts as reached. */
const ARRIVE_EPS_M = 0.01;
/** The server stands "at the path end" within this distance (quantisation ~1.6 cm). */
const END_MATCH_M = 0.25;
/** M6.3: a server that has not moved for this long after its `path` has ended that walk already (s). */
export const START_TIMEOUT_S = 1;
/** M4.6: while steering, a drawn figure this far (m) from the server position snaps to it… */
export const STEER_GUARD_M = 6;
/**
 * …but only when no `steer_ack` arrived for this long (s): while acks flow, the reconciliation
 * itself corrects (and snaps above `SNAP_ERROR_M`), and the state may lag the prediction by
 * speed × (round trip + patch interval), several metres at a high ping.
 */
export const STEER_GUARD_ACK_S = 1.5;
/** M4.6: after a `null` intent, the figure leaves steer mode at the latest after this (s). */
export const STEER_STAND_TIMEOUT_S = 1;
/** M4.6: server tick length used until `setTickMs` (10 Hz). */
const DEFAULT_TICK_MS = 100;

/**
 * M4.15: how far (m) the drawn figure may be off before it jumps instead of blending: `baseM`, or
 * `ERROR_LIMIT_S` of movement when the character is faster than that.
 */
export function errorLimitM(baseM: number, speedMps: number): number {
  return Math.max(baseM, ERROR_LIMIT_S * speedMps);
}

export type SelfMotionMode = 'idle' | 'follow' | 'steer';

export interface AuthoritativeSample {
  x: number;
  z: number;
  heading: number;
  moving: boolean;
}

/** P1: how fast a predicted step from (x, z) is, out of the speed on dry ground. */
export type StepSpeed = (x: number, z: number, dryMps: number) => number;

/** P1: the current that carries the figure. */
interface Ride {
  /** The array of the message: the same path comes a second time, from the app. */
  readonly points: readonly number[];
  readonly path: Polyline;
  readonly speed: number;
  readonly seq: number;
  readonly alongDeg: number;
}

export class SelfMotion {
  private modeValue: SelfMotionMode = 'idle';
  private x = 0;
  private z = 0;
  private heading = 0;
  private walking = false;
  private initialized = false;
  private auth: AuthoritativeSample | null = null;
  private seq: number | null = null;
  private speed: number;

  /** Seconds the newest intent has waited for its answer, null when nothing is pending. */
  private pendingFor: number | null = null;

  // follow (the path stays known after a superseding click, so a rejected click can resume it)
  private path: Polyline | null = null;
  /** `seq` of the path being followed (may be older than `seq` while a newer intent waits). */
  private pathSeq: number | null = null;
  private pathSpeed = 0;
  /** M4.15: speed of the newest movement (path or steering intent), for `errorLimitM`. */
  private motionSpeed = 0;
  private s = 0;
  private offsetX = 0;
  private offsetZ = 0;
  /** The server reported `moving` since this path was adopted. */
  private serverWalked = false;
  /** M6.3: seconds the server has stood since the path was adopted without ever moving. */
  private stoodFor = 0;

  // M4.6 steer mode
  private grid: CollisionGrid | null = null;
  private tickMs = DEFAULT_TICK_MS;
  private predictor: SteerPredictor | null = null;
  /** `seq` of the current steering intent (also its predictor intent). */
  private steerSeq: number | null = null;
  /** Seconds the figure has stood in steer mode after a `null` intent, null while steering. */
  private standingFor: number | null = null;
  /** Seconds since the last `steer_ack` (or since steering started). */
  private sinceAckS = 0;

  // P1 the current of a gully
  private stepSpeed: StepSpeed | null = null;
  private riding: Ride | null = null;
  /** The ride the own stick has just ended, until the server says that it did too. */
  private leftRide: Ride | null = null;
  /** The newest steering intent, also a swallowed one. */
  private lastSteer: { seq: number; angle: number | null; speedMps: number } | null = null;

  constructor(speedMps = 5) {
    this.speed = speedMps;
  }

  get mode(): SelfMotionMode {
    return this.modeValue;
  }

  /** `seq` of the newest movement intent (click or stop), null before the first one. */
  get latestSeq(): number | null {
    return this.seq;
  }

  /** The newest intent was sent and neither its path nor its rejection has arrived yet. */
  get pending(): boolean {
    return this.pendingFor !== null;
  }

  get known(): boolean {
    return this.initialized;
  }

  get pose(): Pose {
    return { x: this.x, z: this.z, heading: this.heading, moving: this.walking };
  }

  /** Fallback walking speed for a path without a valid speed (`welcome.playerSpeedMps`). */
  setSpeed(mps: number): void {
    if (Number.isFinite(mps) && mps > 0) this.speed = mps;
  }

  /** Jumps to a position and forgets any movement (spawn, rejoin, leaving the world). */
  reset(x: number, z: number, heading: number): void {
    this.x = x;
    this.z = z;
    this.heading = heading;
    this.initialized = true;
    this.walking = false;
    this.modeValue = 'idle';
    this.motionSpeed = 0;
    this.pendingFor = null;
    this.path = null;
    this.pathSeq = null;
    this.offsetX = 0;
    this.offsetZ = 0;
    this.leaveSteer();
    this.forgetRide();
  }

  /** Forgets everything (the own character left the view). */
  clear(): void {
    this.initialized = false;
    this.auth = null;
    this.seq = null;
    this.pendingFor = null;
    this.modeValue = 'idle';
    this.path = null;
    this.pathSeq = null;
    this.walking = false;
    this.leaveSteer();
    this.forgetRide();
  }

  /** Latest server state of the own character. The first one places the figure. */
  authoritative(sample: AuthoritativeSample): void {
    this.auth = { ...sample };
    if (!this.initialized) this.reset(sample.x, sample.z, sample.heading);
  }

  /**
   * A movement intent (`move_to`, or `attack` with its approach) with `seq` was sent. It becomes
   * the newest intent and waits for the server's answer; the displayed motion goes on unchanged
   * (no guess where the server will route).
   */
  intend(seq: number): void {
    this.seq = seq;
    this.pendingFor = 0;
    // M4.6: a click or an attack ends the steering (the client released it first): stand where
    // drawn and let the server position pull the figure in until the path arrives.
    if (this.modeValue === 'steer') this.toIdle();
  }

  /** M3 name for an intent whose approach only the server can plan (`attack`): same as `intend`. */
  expect(seq: number): void {
    this.intend(seq);
  }

  /**
   * The server planned a path (`PathMessage`). Ignored (false) unless it answers the newest
   * intent; otherwise the figure continues along it from where it is drawn now.
   */
  follow(points: readonly number[], speed: number, seq: number): boolean {
    if (seq !== this.seq || !this.initialized) return false;
    // P1: the ride that is drawn already.
    if (this.riding?.points === points) {
      this.pendingFor = null;
      return true;
    }
    const path = Polyline.fromFlat(points);
    if (!path) return false;
    this.pendingFor = null;
    this.adopt(path, speed, seq);
    return true;
  }

  /**
   * M4.5 (ADR 0016): the server re-timed a path (walk/run switch): the same route from where it
   * stands, at another speed, under the path's original `seq`. Accepted for the newest intent
   * (then it is an ordinary `follow`) and also for the path the figure is still following while
   * a newer intent waits for its answer: that intent stays pending, and if it is rejected the
   * figure goes on along the re-timed path at the new speed. Anything else is ignored (false).
   */
  retime(points: readonly number[], speed: number, seq: number): boolean {
    return this.continueAlong(points, speed, seq);
  }

  /**
   * M4.15 (ADR 0048): the server appended the next leg to the walk `seq` (`path {extended}`): the
   * rest of the current leg and the new one, from where the server stands. The figure goes on from
   * where it is drawn, without a stop. Like `retime` it also applies while a newer intent waits
   * for its answer (that intent stays pending); a walk that is over is ignored (false).
   */
  extend(points: readonly number[], speed: number, seq: number): boolean {
    return this.continueAlong(points, speed, seq);
  }

  /**
   * P1: a current carries the character along `points` (`path.ride`), whatever `seq` says and whatever the figure did; an intent that waits for its
   * answer goes on waiting. `alongDeg` = `balance.tide.along_deg`. It ends like a walk: the server stands, or something else moves the character.
   */
  ride(points: readonly number[], speed: number, seq: number, alongDeg: number): boolean {
    const path = this.initialized ? Polyline.fromFlat(points) : null;
    if (!path) return false;
    this.adopt(path, speed, seq);
    this.riding = { points, path, speed: this.pathSpeed, seq, alongDeg };
    return true;
  }

  /** P1: the figure is drawn on a current now. */
  get carried(): boolean {
    return this.riding !== null;
  }

  /** The walk `seq` goes on along `points` (which start where the server stands). */
  private continueAlong(points: readonly number[], speed: number, seq: number): boolean {
    const walking = this.modeValue === 'follow' && seq === this.pathSeq;
    if (!walking) return this.follow(points, speed, seq);
    const path = Polyline.fromFlat(points);
    if (!path) return false;
    if (seq === this.seq) this.pendingFor = null;
    // The figure may be ahead of the server by the lead band, measured ALONG the path: around a
    // corner that is more than the straight distance from the start of the new points.
    const before = this.motionSpeed;
    this.adopt(path, speed, seq, Math.max(this.pathSpeed, speed) * FOLLOW_LEAD_S + 1);
    // Slowed down: the lead of the faster walk is blended away, never a jump back.
    this.motionSpeed = Math.max(before, this.motionSpeed);
    return true;
  }

  /**
   * The server refused the newest intent: its previous movement goes on unchanged, and so does
   * the drawn one (the figure never left it while the intent was pending): a running path is
   * followed to its end, a standing figure keeps standing. Ignored (false) for an older intent.
   */
  reject(seq: number): boolean {
    if (seq !== this.seq) return false;
    this.pendingFor = null;
    // M4.6: a refused steering intent (dead, invalid): stop predicting it.
    if (this.modeValue === 'steer' && seq === this.steerSeq) this.toIdle();
    return true;
  }

  /** A stop was sent: stand where drawn and let the server position pull the figure in. */
  stop(seq: number): void {
    this.seq = seq;
    this.pendingFor = null;
    this.toIdle();
  }

  // --- M4.6 steering ------------------------------------------------------------------------

  /** The zone's collision grid (build module); null = not loaded (steering is not predicted). */
  setCollisionGrid(grid: CollisionGrid | null): void {
    if (grid === this.grid) return;
    this.grid = grid;
    this.predictor = null;
    if (this.modeValue === 'steer') this.toIdle();
  }

  /** Server tick length (`1000 / welcome.tickRateHz`): one predicted step per tick. */
  setTickMs(ms: number): void {
    if (!Number.isFinite(ms) || !(ms > 0) || ms === this.tickMs) return;
    this.tickMs = ms;
    this.predictor = null;
    if (this.modeValue === 'steer') this.toIdle();
  }

  /** P1: predicted steps ask here how fast they are (`SteerPredictorOptions.speedAt`), null = as fast as the intent says. */
  setStepSpeed(stepSpeed: StepSpeed | null): void {
    this.stepSpeed = stepSpeed;
  }

  /** `seq` of the current steering intent, null when not steering. */
  get steeringSeq(): number | null {
    return this.modeValue === 'steer' ? this.steerSeq : null;
  }

  /**
   * A `steer {angle, seq}` was sent (new intent, not a heartbeat). `speedMps` is the server's exact
   * double (`playerSpeedMps` or `playerSpeedMps * runFactor`). Returns false when nothing is
   * predicted (no own figure, or no collision grid yet: the figure then blends to the server).
   */
  steer(seq: number, angle: number | null, speedMps: number): boolean {
    if (!this.initialized) return false;
    this.seq = seq;
    this.pendingFor = null;
    this.lastSteer = { seq, angle, speedMps };
    const { riding } = this;
    if (riding && this.staysOn(riding, angle)) return true;
    const predictor = this.ensurePredictor();
    if (!predictor) {
      if (this.modeValue !== 'idle') this.toIdle();
      return false;
    }
    if (this.modeValue !== 'steer') {
      if (angle === null) {
        // Releasing keys that were never predicted: nothing to stand in.
        if (this.modeValue === 'follow') this.toIdle();
        return false;
      }
      // P1: from where the figure is drawn: the server carries it on until it hears of this, and the state is as old as the way to the server is long.
      this.enterSteer(predictor, riding ? { x: this.x, z: this.z } : undefined);
      this.leftRide = riding;
    }
    this.steerSeq = seq;
    // Coming off a ride the corrections are as large as its speed, they must not turn into jumps.
    this.motionSpeed = Math.max(speedMps, this.leftRide?.speed ?? 0);
    predictor.setIntent(seq, angle, speedMps);
    this.standingFor = angle === null ? 0 : null;
    return true;
  }

  /** New speed for the current steering intent (run lockout from `run_state`). */
  steerSpeed(speedMps: number): void {
    if (this.lastSteer) this.lastSteer = { ...this.lastSteer, speedMps };
    if (this.modeValue !== 'steer') return;
    // A slower speed must not turn the corrections of the faster steps still under way into jumps.
    this.motionSpeed = Math.max(this.motionSpeed, speedMps);
    this.predictor?.setSpeed(speedMps);
  }

  /**
   * A `steer_ack`: reconcile the prediction (rebase + replay). The shift of the predicted head
   * becomes a decaying visual offset (or a snap). An ack that ends the current intent (`active`
   * false: released, expired, superseded, immobile) leaves steer mode. Null when not steering.
   */
  steerAck(ack: SteerAckSample): SteerReconcileResult | null {
    if (this.riding) return this.steppedOff(ack);
    const predictor = this.predictor;
    if (this.modeValue !== 'steer' || !predictor) return null;
    if (this.leftRide) {
      const ride = this.leftRide;
      if (ack.active && ack.steps > 0) this.leftRide = null;
      else if (ack.ended === 'superseded' && ack.steps === 0 && ack.seq === this.steerSeq) {
        // P1: for the server the stick still pointed along the current.
        this.adopt(ride.path, ride.speed, ride.seq, ride.path.length);
        this.riding = ride;
        return null;
      }
    }
    const result = predictor.reconcile(ack);
    this.sinceAckS = 0;
    // The predictor's own `snapped` knows only the fixed limit; M4.15 decides here with the speed.
    this.offsetX -= result.shiftX;
    this.offsetZ -= result.shiftZ;
    if (Math.hypot(this.offsetX, this.offsetZ) > this.snapLimitM) {
      this.offsetX = 0;
      this.offsetZ = 0;
    }
    if (!ack.active && ack.seq === this.steerSeq) {
      // Draw the server position (plus the fading offset) once more, then stand there.
      const at = predictor.renderPosition();
      this.x = at.x + this.offsetX;
      this.z = at.z + this.offsetZ;
      this.toIdle();
    }
    return result;
  }

  private ensurePredictor(): SteerPredictor | null {
    if (this.predictor) return this.predictor;
    if (!this.grid) return null;
    this.predictor = new SteerPredictor({
      grid: this.grid,
      tickMs: this.tickMs,
      speedAt: (x, z, dryMps) => this.stepSpeed?.(x, z, dryMps) ?? dryMps,
    });
    return this.predictor;
  }

  /** P1: standing keys and a stick that points along the current are no step of one's own. */
  private staysOn({ alongDeg, path }: Ride, angle: number | null): boolean {
    const heading = path.headingAt(this.s);
    return angle === null || (heading !== null && isAlongFlow(angle, heading, alongDeg));
  }

  /** P1: the server steers the character the figure still rides on: it saw the stick beside the current. */
  private steppedOff(ack: SteerAckSample): SteerReconcileResult | null {
    const steer = this.lastSteer;
    const predictor = ack.active && steer ? this.ensurePredictor() : null;
    if (!steer || !predictor) return null;
    this.enterSteer(predictor, ack);
    this.steerSeq = steer.seq;
    this.motionSpeed = Math.max(this.motionSpeed, steer.speedMps);
    predictor.setIntent(steer.seq, steer.angle, steer.speedMps);
    this.standingFor = steer.angle === null ? 0 : null;
    return predictor.reconcile(ack);
  }

  private forgetRide(): void {
    this.riding = null;
    this.leftRide = null;
  }

  /** Starts predicting from the server position; the drawn figure keeps its place via the offset. */
  private enterSteer(
    predictor: SteerPredictor,
    base: GroundPoint = this.auth ?? { x: this.x, z: this.z },
  ): void {
    predictor.reset(base.x, base.z);
    const start = predictor.position;
    this.offsetX = this.x - start.x;
    this.offsetZ = this.z - start.z;
    if (Math.hypot(this.offsetX, this.offsetZ) > this.snapLimitM) {
      this.offsetX = 0;
      this.offsetZ = 0;
    }
    this.path = null;
    this.pathSeq = null;
    this.forgetRide();
    this.sinceAckS = 0;
    this.modeValue = 'steer';
  }

  private updateSteer(dtS: number): void {
    const predictor = this.predictor;
    if (!predictor) {
      this.toIdle();
      return;
    }
    predictor.advance(dtS * 1000);
    const k = smoothingFactor(dtS, RECONCILE_RATE);
    this.offsetX *= 1 - k;
    this.offsetZ *= 1 - k;
    const at = predictor.renderPosition();
    const x = at.x + this.offsetX;
    const z = at.z + this.offsetZ;
    const auth = this.auth;
    this.sinceAckS += dtS;
    if (
      auth &&
      this.sinceAckS > STEER_GUARD_ACK_S &&
      Math.hypot(x - auth.x, z - auth.z) > errorLimitM(STEER_GUARD_M, this.motionSpeed)
    ) {
      this.snapTo(auth);
      this.walking = false;
      return;
    }
    this.x = x;
    this.z = z;
    const heading = predictor.heading;
    if (heading !== null) this.heading = heading;
    this.walking = predictor.steering && predictor.moved;
    if (this.standingFor !== null) {
      this.standingFor += dtS;
      if (this.standingFor > STEER_STAND_TIMEOUT_S) this.toIdle();
    }
  }

  /**
   * M6.3: the server said that the character stands (a conversation opened): the walk is over, the figure
   * blends to where the server has it. Without this it went on to the end of a path the server had cut.
   */
  settle(): void {
    if (this.modeValue === 'follow') this.toIdle();
  }

  /** Beyond this error (m) the figure jumps (`SNAP_ERROR_M`, more at a high speed). */
  private get snapLimitM(): number {
    return errorLimitM(SNAP_ERROR_M, this.motionSpeed);
  }

  private leaveSteer(): void {
    this.steerSeq = null;
    this.standingFor = null;
  }

  /** Advances the displayed position by `dtS` seconds and returns it. */
  update(dtS: number): Pose {
    if (!this.initialized || !(dtS > 0)) return this.pose;
    if (this.pendingFor !== null) {
      this.pendingFor += dtS;
      // No answer in time (lost message): stop waiting; the server position decides.
      if (this.pendingFor > PENDING_TIMEOUT_S) this.pendingFor = null;
    }
    if (this.modeValue === 'steer') {
      this.updateSteer(dtS);
      return this.pose;
    }
    const fromX = this.x;
    const fromZ = this.z;
    if (this.modeValue === 'follow') this.updateFollow(dtS);
    else if (this.modeValue === 'idle') this.updateIdle(dtS);
    const moved = Math.sqrt((this.x - fromX) ** 2 + (this.z - fromZ) ** 2);
    this.walking = moved / dtS > WALKING_SPEED_MPS;
    return this.pose;
  }

  private updateFollow(dtS: number): void {
    const path = this.path;
    if (!path) {
      this.toIdle();
      return;
    }
    const k = smoothingFactor(dtS, RECONCILE_RATE);
    const advanced = Math.min(this.s + this.pathSpeed * dtS, path.length);
    this.offsetX *= 1 - k;
    this.offsetZ *= 1 - k;

    const auth = this.auth;
    if (!auth) {
      this.s = advanced;
    } else {
      const maxLead = this.pathSpeed * FOLLOW_LEAD_S;
      const server = path.project(auth.x, auth.z);
      if (server.distance > this.snapLimitM) {
        // The server is somewhere else entirely: this path no longer describes it.
        this.snapTo(auth);
        return;
      }
      // Walk on, but never past the end of the lead band; beyond it (or behind the server)
      // blend towards the band.
      const limit = server.s + maxLead;
      const next = this.s <= limit ? Math.min(advanced, limit) : this.s;
      const desired = Math.min(Math.max(next, server.s), limit);
      this.s = next + (desired - next) * k;
      const drawn = path.pointAt(this.s);
      const error =
        Math.sqrt((drawn.x + this.offsetX - auth.x) ** 2 + (drawn.z + this.offsetZ - auth.z) ** 2) -
        Math.min(Math.max(this.s - server.s, 0), maxLead);
      if (error > this.snapLimitM) {
        this.s = server.s;
        this.offsetX = 0;
        this.offsetZ = 0;
      }
    }

    const point = path.pointAt(this.s);
    this.x = point.x + this.offsetX;
    this.z = point.z + this.offsetZ;
    const heading = path.headingAt(this.s);
    if (heading !== null) this.heading = heading;

    if (!auth) return;
    if (auth.moving) {
      this.serverWalked = true;
      return;
    }
    // The server stands. Either it walked and has finished (arrived, or stopped for its own
    // reasons), or it has not started yet: then the path is done only once the figure is at the
    // end and the server stands there too (a path shorter than one tick never shows `moving`).
    const end = path.end;
    // M6.3: a walk that a game system ends within its first tick (a conversation opens in range) shows
    // neither: a server that has not set out for so long will not.
    this.stoodFor += dtS;
    const serverAtEnd = Math.sqrt((auth.x - end.x) ** 2 + (auth.z - end.z) ** 2) <= END_MATCH_M;
    if (
      this.serverWalked ||
      this.stoodFor > START_TIMEOUT_S ||
      (this.s >= path.length - ARRIVE_EPS_M && serverAtEnd)
    ) {
      this.toIdle();
    }
  }

  private updateIdle(dtS: number): void {
    const auth = this.auth;
    if (!auth) return;
    const dx = auth.x - this.x;
    const dz = auth.z - this.z;
    const distance = Math.sqrt(dx * dx + dz * dz);
    if (distance > this.snapLimitM) {
      this.snapTo(auth);
      return;
    }
    if (distance > IDLE_TOLERANCE_M) {
      const k = smoothingFactor(dtS, RECONCILE_RATE);
      this.x += dx * k;
      this.z += dz * k;
    }
    if (!auth.moving && distance <= IDLE_TOLERANCE_M) this.heading = auth.heading;
  }

  private adopt(path: Polyline, speed: number, seq: number, leadM = 0): void {
    this.forgetRide();
    this.path = path;
    this.pathSeq = seq;
    this.pathSpeed = Number.isFinite(speed) && speed > 0 ? speed : this.speed;
    this.motionSpeed = this.pathSpeed;
    // The path starts where the server stood when it planned it; the figure is drawn at or close
    // behind/ahead of that point (lead band), so only the start of the path is searched.
    const start = path.points[0] as GroundPoint;
    const fromStart = Math.sqrt((this.x - start.x) ** 2 + (this.z - start.z) ** 2);
    this.enterFollow(Math.max(fromStart + 0.5, leadM));
  }

  private enterFollow(maxS: number): void {
    const path = this.path;
    if (!path) return;
    const projection = path.project(this.x, this.z, maxS);
    this.s = projection.s;
    const point = path.pointAt(this.s);
    this.offsetX = this.x - point.x;
    this.offsetZ = this.z - point.z;
    this.serverWalked = false;
    this.stoodFor = 0;
    if (projection.distance > this.snapLimitM) {
      this.offsetX = 0;
      this.offsetZ = 0;
      this.x = point.x;
      this.z = point.z;
    }
    this.leaveSteer();
    this.modeValue = 'follow';
  }

  private toIdle(): void {
    this.modeValue = 'idle';
    this.path = null;
    this.pathSeq = null;
    this.offsetX = 0;
    this.offsetZ = 0;
    this.leaveSteer();
    this.forgetRide();
  }

  private snapTo(auth: AuthoritativeSample): void {
    this.x = auth.x;
    this.z = auth.z;
    this.heading = auth.heading;
    this.toIdle();
  }
}
