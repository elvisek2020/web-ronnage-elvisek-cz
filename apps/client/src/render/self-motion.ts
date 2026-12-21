/**
 * Displayed position of the own character with light prediction (PRD §3, M2 §7.3). The server
 * stays authoritative; this only decides where to draw the figure between its updates:
 *
 * - `predict`: right after a click, walk straight to the clicked point at the welcome speed for at
 *   most `PREDICT_MAX_S` (until the server's `path` arrives);
 * - `follow`: walk along the server path from the displayed position (projected onto the path,
 *   any sideways offset fades out) at the path speed;
 * - `idle`: stand.
 *
 * Every frame the displayed position is compared with the latest authoritative position `a`
 * (server `x`/`z`, ~RTT/2 + up to one patch old). While following, the figure may lead `a` along
 * the path by up to `speed * FOLLOW_LEAD_S`; outside that band, or when idle and off by more than
 * `IDLE_TOLERANCE_M`, it blends towards `a` (+ the allowed lead) with `smoothingFactor(dt, 8)`.
 * An error above `SNAP_ERROR_M` snaps. Pure: no DOM, no clocks (dt is passed in).
 */
import type { Pose } from './interpolation';
import { Polyline, type GroundPoint } from './polyline';
import { smoothingFactor } from './smoothing';

/** Longest straight-line prediction without a server path (s). */
export const PREDICT_MAX_S = 0.5;
/** How far (in seconds of walking) the figure may run ahead of the server along the path. */
export const FOLLOW_LEAD_S = 0.35;
/** Blend rate towards the authoritative position (1/s). */
export const RECONCILE_RATE = 8;
/** Beyond this error (m) the figure jumps to the server position. */
export const SNAP_ERROR_M = 3;
/** Idle figures closer than this (m) to the server position are left alone. */
export const IDLE_TOLERANCE_M = 0.05;
/** Displayed speed (m/s) above which the figure counts as walking (walk animation). */
const WALKING_SPEED_MPS = 0.6;
/** Distance (m) at which the end of a path counts as reached. */
const ARRIVE_EPS_M = 0.01;
/** The server stands "at the path end" within this distance (quantisation ~1.6 cm). */
const END_MATCH_M = 0.25;

export type SelfMotionMode = 'idle' | 'predict' | 'follow';

export interface AuthoritativeSample {
  x: number;
  z: number;
  heading: number;
  moving: boolean;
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

  // predict
  private target: GroundPoint = { x: 0, z: 0 };
  private predictElapsed = 0;

  // follow (the path stays known after a superseding click, so a rejected click can resume it)
  private path: Polyline | null = null;
  private pathSpeed = 0;
  private s = 0;
  private offsetX = 0;
  private offsetZ = 0;
  /** The server reported `moving` since this path was adopted. */
  private serverWalked = false;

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

  get known(): boolean {
    return this.initialized;
  }

  get pose(): Pose {
    return { x: this.x, z: this.z, heading: this.heading, moving: this.walking };
  }

  /** Walking speed used for prediction (`welcome.playerSpeedMps`). */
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
    this.path = null;
    this.offsetX = 0;
    this.offsetZ = 0;
  }

  /** Forgets everything (the own character left the view). */
  clear(): void {
    this.initialized = false;
    this.auth = null;
    this.seq = null;
    this.modeValue = 'idle';
    this.path = null;
    this.walking = false;
  }

  /** Latest server state of the own character. The first one places the figure. */
  authoritative(sample: AuthoritativeSample): void {
    this.auth = { ...sample };
    if (!this.initialized) this.reset(sample.x, sample.z, sample.heading);
  }

  /** A click was sent: start walking towards it at once. */
  predict(x: number, z: number, seq: number): void {
    this.seq = seq;
    if (!this.initialized) return;
    this.modeValue = 'predict';
    this.target = { x, z };
    this.predictElapsed = 0;
  }

  /**
   * The server planned a path (`PathMessage`). Ignored (false) unless it answers the newest
   * intent; otherwise the figure continues along it from where it is drawn now.
   */
  follow(points: readonly number[], speed: number, seq: number): boolean {
    if (seq !== this.seq || !this.initialized) return false;
    const path = Polyline.fromFlat(points);
    if (!path) return false;
    this.path = path;
    this.pathSpeed = Number.isFinite(speed) && speed > 0 ? speed : this.speed;
    // The figure ran ahead of the path start by at most what it walked since the click.
    const start = path.points[0] as GroundPoint;
    const walked = Math.sqrt((this.x - start.x) ** 2 + (this.z - start.z) ** 2);
    this.enterFollow(walked + 0.5);
    return true;
  }

  /**
   * The server refused the newest intent: its previous movement goes on unchanged. Resume the
   * previous path if the server still walks it, else stand and blend to the server position.
   * Ignored (false) for an older intent.
   */
  reject(seq: number): boolean {
    if (seq !== this.seq) return false;
    if (this.path && this.auth?.moving) this.enterFollow(Number.POSITIVE_INFINITY);
    else this.toIdle();
    return true;
  }

  /**
   * An intent whose path only the server can plan was sent (M3 `attack`: approach to range):
   * it becomes the newest intent without any straight-line guess; its `path` is followed as usual.
   */
  expect(seq: number): void {
    this.seq = seq;
  }

  /** A stop was sent: stand where drawn and let the server position pull the figure in. */
  stop(seq: number): void {
    this.seq = seq;
    this.toIdle();
  }

  /** Advances the displayed position by `dtS` seconds and returns it. */
  update(dtS: number): Pose {
    if (!this.initialized || !(dtS > 0)) return this.pose;
    const fromX = this.x;
    const fromZ = this.z;
    if (this.modeValue === 'predict') this.updatePredict(dtS);
    if (this.modeValue === 'follow') this.updateFollow(dtS);
    else if (this.modeValue === 'idle') this.updateIdle(dtS);
    const moved = Math.sqrt((this.x - fromX) ** 2 + (this.z - fromZ) ** 2);
    this.walking = moved / dtS > WALKING_SPEED_MPS;
    return this.pose;
  }

  private updatePredict(dtS: number): void {
    this.predictElapsed += dtS;
    if (this.predictElapsed > PREDICT_MAX_S) {
      // No path in time: stop guessing and let the server position decide.
      this.toIdle();
      return;
    }
    const dx = this.target.x - this.x;
    const dz = this.target.z - this.z;
    const distance = Math.sqrt(dx * dx + dz * dz);
    if (distance <= ARRIVE_EPS_M) return;
    const step = Math.min(this.speed * dtS, distance);
    this.x += (dx / distance) * step;
    this.z += (dz / distance) * step;
    this.heading = Math.atan2(dx, dz);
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
      if (server.distance > SNAP_ERROR_M) {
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
      if (error > SNAP_ERROR_M) {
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
    const serverAtEnd = Math.sqrt((auth.x - end.x) ** 2 + (auth.z - end.z) ** 2) <= END_MATCH_M;
    if (this.serverWalked || (this.s >= path.length - ARRIVE_EPS_M && serverAtEnd)) this.toIdle();
  }

  private updateIdle(dtS: number): void {
    const auth = this.auth;
    if (!auth) return;
    const dx = auth.x - this.x;
    const dz = auth.z - this.z;
    const distance = Math.sqrt(dx * dx + dz * dz);
    if (distance > SNAP_ERROR_M) {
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

  private enterFollow(maxS: number): void {
    const path = this.path;
    if (!path) return;
    const projection = path.project(this.x, this.z, maxS);
    this.s = projection.s;
    const point = path.pointAt(this.s);
    this.offsetX = this.x - point.x;
    this.offsetZ = this.z - point.z;
    this.serverWalked = false;
    if (projection.distance > SNAP_ERROR_M) {
      this.offsetX = 0;
      this.offsetZ = 0;
      this.x = point.x;
      this.z = point.z;
    }
    this.modeValue = 'follow';
  }

  private toIdle(): void {
    this.modeValue = 'idle';
    this.path = null;
    this.offsetX = 0;
    this.offsetZ = 0;
  }

  private snapTo(auth: AuthoritativeSample): void {
    this.x = auth.x;
    this.z = auth.z;
    this.heading = auth.heading;
    this.toIdle();
  }
}
