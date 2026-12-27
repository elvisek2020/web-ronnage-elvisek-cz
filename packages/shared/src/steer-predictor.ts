/**
 * M4.6 (ADR 0022 §4, docs/milestones/M4.6.md §7.4): client-side prediction and reconciliation of
 * keyboard steering. Pure (no DOM, no clocks: elapsed time is passed in), so the browser client
 * (`render/self-motion.ts`) and the node desync harness (`tools/sim-runner`, scenario `steer`) run
 * the same code against the same `stepWithCollision` as the server.
 *
 * Model: the predictor runs fixed local steps of `tickMs` (the server tick). Every step is tagged
 * with the steering intent that was current (`seq`) and its 1-based index inside that intent
 * (`k`), and stored in a ring of `historySize` entries with the angle, the step length and the
 * resulting unit position. A `steer_ack {seq, steps: n, x, z}` names the server position after the
 * n-th step of intent `seq`; the predictor finds its own entry (seq, n), measures the error, then
 * rebases on the server position and replays every later entry (ADR 0022 §4.3 for the cases where
 * the server applied more or fewer steps of an intent than the client).
 *
 * FINAL CONTRACT (designer): the interface; implemented by writer W1 (M4.6.md §4.6).
 */
import {
  cellUnitsOf,
  fromSteerUnits,
  headingOfSteerAngle,
  steerStepUnits,
  stepWithCollision,
  toSteerUnits,
  type CollisionGrid,
} from './steering';

export interface SteerPredictorOptions {
  /** Collision grid of the zone (from the build module, or `openCollisionGrid`). */
  grid: CollisionGrid;
  /** Length of one local step in ms = server tick (`1000 / welcome.tickRateHz`). */
  tickMs: number;
  /** Ring size in steps (default `STEER_HISTORY_STEPS`). */
  historySize?: number;
  /** Most steps one `advance` runs (frame hitch / background tab cap; default 5). */
  maxStepsPerAdvance?: number;
  /**
   * P1 (ADR 0095): how fast a step is that begins at (x, z) metres, out of the speed the intent was given (`dryMps`): water slows. Asked for every local
   * step and again for every replayed one, so a correction that moves the waterline under a step moves its speed too. It must give the double of the
   * server. Absent = every step is as fast as the intent says.
   */
  speedAt?: (x: number, z: number, dryMps: number) => number;
}

/** The parts of a `steer_ack` the predictor reads (protocol `SteerAckMessage`). */
export interface SteerAckSample {
  seq: number;
  steps: number;
  x: number;
  z: number;
  active: boolean;
  /** P1: `superseded` with no step = something else carries the character (`SelfMotion.ride`). */
  ended?: string;
}

export interface SteerReconcileResult {
  /**
   * Distance in metres between the server position and the client's prediction after the same
   * step (the desync metric), null when the ack had no comparable entry (unknown or aged-out seq,
   * `null` intent, `steps` 0).
   */
  error: number | null;
  /**
   * How far the predicted head position moved by this reconciliation (metres, new − old). The
   * renderer adds `-shift` to its visual offset and lets it decay (no visible jump).
   */
  shiftX: number;
  shiftZ: number;
  /** |shift| exceeded `STEER_SNAP_M`: the renderer jumps instead of blending. */
  snapped: boolean;
  /** The ack says the server stopped steering the current intent (`active: false`). */
  ended: boolean;
}

/** Default ring size: 6.4 s of steps at 10 Hz, far more than any sane RTT. */
export const STEER_HISTORY_STEPS = 64;
/** Corrections above this (m) snap instead of blending (same as `SNAP_ERROR_M` of SelfMotion). */
export const STEER_SNAP_M = 3;

/** Default cap of local steps per `advance` (a frame hitch or a background tab drops the rest). */
const DEFAULT_MAX_STEPS_PER_ADVANCE = 5;
/** How many recent intents keep their step count for reconciliation (case 2 of `reconcile`). */
const INTENT_MEMORY = 16;

/** One local step in the history ring (units; `ord` orders intents, newest = highest). */
interface HistoryEntry {
  seq: number;
  /** 1-based step index inside intent `seq`. */
  k: number;
  angle: number;
  /** Speed on dry ground: what the water makes of it is asked where the step begins. */
  mps: number;
  x: number;
  z: number;
  ord: number;
}

/** Steps the client ran per intent (newest intents only), for acks of intents already left. */
interface IntentRecord {
  ord: number;
  steps: number;
}

const NO_CHANGE: SteerReconcileResult = {
  error: null,
  shiftX: 0,
  shiftZ: 0,
  snapped: false,
  ended: false,
};

export class SteerPredictor {
  private readonly grid: CollisionGrid;
  private readonly tickMs: number;
  private readonly historySize: number;
  private readonly maxStepsPerAdvance: number;
  private readonly speedAt: SteerPredictorOptions['speedAt'];

  /** Head position (after the newest local step) and the one before it, in units. */
  private x = 0;
  private z = 0;
  private prevX = 0;
  private prevZ = 0;
  /** Milliseconds accumulated towards the next local step. */
  private acc = 0;
  private lastMoved = false;

  private intentSeq: number | null = null;
  private intentAngle: number | null = null;
  private intentOrd = 0;
  private mps = 0;
  /** Steps taken in the current intent (k of its newest entry). */
  private k = 0;

  private history: HistoryEntry[] = [];
  private readonly intents = new Map<number, IntentRecord>();

  constructor(options: SteerPredictorOptions) {
    cellUnitsOf(options.grid); // throws early for a grid steering cannot use
    if (!(options.tickMs > 0) || !Number.isFinite(options.tickMs)) {
      throw new RangeError('SteerPredictor: tickMs must be a finite number > 0');
    }
    this.grid = options.grid;
    this.speedAt = options.speedAt;
    this.tickMs = options.tickMs;
    this.historySize = Math.max(1, Math.floor(options.historySize ?? STEER_HISTORY_STEPS));
    this.maxStepsPerAdvance = Math.max(
      1,
      Math.floor(options.maxStepsPerAdvance ?? DEFAULT_MAX_STEPS_PER_ADVANCE),
    );
  }

  /** Places the prediction at a position in metres and forgets the history and the intent. */
  reset(x: number, z: number): void {
    this.x = toSteerUnits(x);
    this.z = toSteerUnits(z);
    this.prevX = this.x;
    this.prevZ = this.z;
    this.acc = 0;
    this.lastMoved = false;
    this.intentSeq = null;
    this.intentAngle = null;
    this.mps = 0;
    this.k = 0;
    this.history = [];
    this.intents.clear();
  }

  /**
   * The client just sent `steer {angle, seq}`: following local steps belong to intent `seq`
   * (k restarts at 1). `speedMps` is the exact server double (`playerSpeedMps` or
   * `playerSpeedMps * runFactor`). A non-null intent after standing takes its first step on the
   * next `advance` (no dead time). `angle` null = stand (steps keep the position).
   */
  setIntent(seq: number, angle: number | null, speedMps: number): void {
    const wasSteering = this.intentAngle !== null;
    this.intentOrd += 1;
    this.intentSeq = seq;
    this.intentAngle = angle;
    this.k = 0;
    this.mps = speedMps;
    this.rememberIntent(seq);
    // The server applies a new intent in the tick it arrives: step at once instead of waiting
    // for the next local phase (the phase restarts here).
    if (angle !== null && !wasSteering) this.acc = this.tickMs;
  }

  /** New speed for the following steps of the current intent (run lockout, run toggle). */
  setSpeed(speedMps: number): void {
    this.mps = speedMps;
  }

  /**
   * Runs the whole local steps due after `dtMs` more milliseconds; returns how many steering
   * steps ran (0 while standing: standing time only lets the drawn position settle on the head).
   * At most `maxStepsPerAdvance` steps run, surplus whole steps are dropped.
   */
  advance(dtMs: number): number {
    if (Number.isFinite(dtMs) && dtMs > 0) this.acc += dtMs;
    const due = Math.floor(this.acc / this.tickMs);
    if (due <= 0) return 0;
    this.acc -= due * this.tickMs;
    const angle = this.intentAngle;
    if (angle === null || this.intentSeq === null) {
      this.prevX = this.x;
      this.prevZ = this.z;
      this.lastMoved = false;
      return 0;
    }
    const steps = Math.min(due, this.maxStepsPerAdvance);
    for (let i = 0; i < steps; i++) {
      const r = this.step(this.x, this.z, angle, this.mps);
      this.prevX = this.x;
      this.prevZ = this.z;
      this.lastMoved = r.x !== this.x || r.z !== this.z;
      this.x = r.x;
      this.z = r.z;
      this.k += 1;
      this.push({
        seq: this.intentSeq,
        k: this.k,
        angle,
        mps: this.mps,
        x: r.x,
        z: r.z,
        ord: this.intentOrd,
      });
    }
    const record = this.intents.get(this.intentSeq);
    if (record) record.steps = this.k;
    return steps;
  }

  /**
   * Reconciles with a `steer_ack` (rebase + replay); see `SteerReconcileResult`. Cases
   * (docs/milestones/M4.6.md §4.6):
   *
   * 1. `steps > 0` and the history has the entry (seq, steps): error = |ack − entry|; the head is
   *    rebuilt from the ack position by replaying every later entry; older entries are dropped.
   * 2. `steps > 0`, the intent is known but the client ran fewer steps of it: no error; rebase on
   *    the ack and replay only the entries of later intents (the current intent's step counter
   *    jumps to `steps`, so later acks of it match again).
   * 3. `active: false` for the current intent: the server stopped it (expired, immobile,
   *    superseded, or the ack of a `null` intent): position := ack, the predictor stands, history
   *    cleared, `ended: true` (the error of case 1 is still reported when the entry exists).
   * 4. Anything else (unknown or aged-out seq, `steps` 0 of an older intent): ignored.
   */
  reconcile(ack: SteerAckSample): SteerReconcileResult {
    const ax = toSteerUnits(ack.x);
    const az = toSteerUnits(ack.z);
    if (!Number.isFinite(ax) || !Number.isFinite(az)) return { ...NO_CHANGE };
    const oldX = this.x;
    const oldZ = this.z;
    const current = this.intentSeq !== null && ack.seq === this.intentSeq;
    const matchIndex =
      ack.steps > 0 ? this.history.findIndex((e) => e.seq === ack.seq && e.k === ack.steps) : -1;
    const match = matchIndex >= 0 ? (this.history[matchIndex] as HistoryEntry) : null;
    const error = match ? fromSteerUnits(Math.hypot(ax - match.x, az - match.z)) : null;

    if (!ack.active && current) {
      // 3. the server ended the current intent
      this.x = ax;
      this.z = az;
      this.intentAngle = null;
      this.lastMoved = false;
      this.history = [];
      return this.result(oldX, oldZ, error, true);
    }

    if (match) {
      // 1. rebase on the matched step, replay the later ones
      this.history.splice(0, matchIndex + 1);
      this.replayFrom(ax, az);
      return this.result(oldX, oldZ, error, false);
    }

    if (ack.steps > 0) {
      const record = this.intents.get(ack.seq);
      if (record && record.steps < ack.steps) {
        // 2. the server applied the intent longer than the client did
        this.history = this.history.filter((e) => e.ord > record.ord);
        if (current) {
          this.k = ack.steps;
          record.steps = ack.steps;
        }
        this.replayFrom(ax, az);
        return this.result(oldX, oldZ, null, false);
      }
    }
    // 4. nothing comparable
    return { ...NO_CHANGE };
  }

  /** Predicted position after the newest local step, metres. */
  get position(): { x: number; z: number } {
    return { x: fromSteerUnits(this.x), z: fromSteerUnits(this.z) };
  }

  /**
   * Position to draw now, metres: between the last two steps by the fraction of the step that has
   * elapsed (smooth above 10 Hz). The renderer adds its decaying correction offset on top.
   */
  renderPosition(): { x: number; z: number } {
    const f = Math.min(1, Math.max(0, this.acc / this.tickMs));
    return {
      x: fromSteerUnits(this.prevX + (this.x - this.prevX) * f),
      z: fromSteerUnits(this.prevZ + (this.z - this.prevZ) * f),
    };
  }

  /** Heading (radians) of the current non-null intent, null while standing. */
  get heading(): number | null {
    return this.intentAngle === null ? null : headingOfSteerAngle(this.intentAngle);
  }

  /** `seq` of the current intent, null before the first one. */
  get seq(): number | null {
    return this.intentSeq;
  }

  /** The current intent has an angle (the character is steered, possibly against a wall). */
  get steering(): boolean {
    return this.intentAngle !== null;
  }

  /** The newest local step changed the position (walk animation; false when pressed into a wall). */
  get moved(): boolean {
    return this.lastMoved;
  }

  /** One step of the server from (x, z) units. */
  private step(x: number, z: number, angle: number, dryMps: number): { x: number; z: number } {
    const { grid, speedAt, tickMs } = this;
    const mps = speedAt ? speedAt(fromSteerUnits(x), fromSteerUnits(z), dryMps) : dryMps;
    return stepWithCollision(grid, x, z, angle, steerStepUnits(mps, tickMs));
  }

  private push(entry: HistoryEntry): void {
    this.history.push(entry);
    if (this.history.length > this.historySize) {
      this.history.splice(0, this.history.length - this.historySize);
    }
  }

  private rememberIntent(seq: number): void {
    this.intents.delete(seq);
    this.intents.set(seq, { ord: this.intentOrd, steps: 0 });
    while (this.intents.size > INTENT_MEMORY) {
      const oldest = this.intents.keys().next();
      if (oldest.done) break;
      this.intents.delete(oldest.value);
    }
  }

  /** Head := (x, z), then every remaining history entry is stepped again from it. */
  private replayFrom(x: number, z: number): void {
    let cx = x;
    let cz = z;
    for (const entry of this.history) {
      const r = this.step(cx, cz, entry.angle, entry.mps);
      cx = r.x;
      cz = r.z;
      entry.x = cx;
      entry.z = cz;
    }
    this.x = cx;
    this.z = cz;
  }

  private result(
    oldX: number,
    oldZ: number,
    error: number | null,
    ended: boolean,
  ): SteerReconcileResult {
    const dx = this.x - oldX;
    const dz = this.z - oldZ;
    // The step being drawn moves with the head, so the renderer's -shift offset hides it exactly.
    this.prevX += dx;
    this.prevZ += dz;
    const shiftX = fromSteerUnits(dx);
    const shiftZ = fromSteerUnits(dz);
    return {
      error,
      shiftX,
      shiftZ,
      snapped: Math.hypot(shiftX, shiftZ) > STEER_SNAP_M,
      ended,
    };
  }
}
