import { MathUtils, Vector3, type PerspectiveCamera } from 'three';
import { smoothingFactor } from './smoothing';

export interface CameraRigOptions {
  /** Default horizontal angle around the target in radians (0 = camera south of the target, looking north). */
  yaw: number;
  /** Default angle above the ground plane in radians. */
  pitch: number;
  /** Tilt limits (radians): low = look over the landscape, high = straight down (at most 90°). */
  minPitch: number;
  maxPitch: number;
  minDistance: number;
  maxDistance: number;
  distance: number;
  /** Rotation per pixel of right-drag (radians). */
  yawPerPixel: number;
  /** Rotation speed while Q/E is held (radians per second). */
  yawPerSecond: number;
  /** Tilt per pixel of vertical right-drag (radians). */
  pitchPerPixel: number;
  /** Tilt speed while ↑/↓ is held (radians per second). */
  pitchPerSecond: number;
}

/** Angled third-person view in the spirit of classic tab-target MMOs (M2 §7.1). */
export const DEFAULT_CAMERA_RIG: CameraRigOptions = {
  yaw: MathUtils.degToRad(45),
  pitch: MathUtils.degToRad(45),
  // M4.14: 10°–90°. The up vector follows yaw and pitch (`apply`), so 90° is a stable top view.
  minPitch: MathUtils.degToRad(10),
  maxPitch: MathUtils.degToRad(90),
  minDistance: 10,
  maxDistance: 60,
  distance: 22,
  yawPerPixel: MathUtils.degToRad(0.3),
  yawPerSecond: MathUtils.degToRad(90),
  pitchPerPixel: MathUtils.degToRad(0.25),
  pitchPerSecond: MathUtils.degToRad(45),
};

/** M6.2: the camera never goes lower than this above the terrain (m, M6.2 §11.8). */
export const CAMERA_GROUND_CLEARANCE_M = 1.5;
/** M6.2: samples along the view ray when checking the terrain between target and camera. */
const GROUND_RAY_SAMPLES = 24;
/** M4.14: a hill in the way first tilts the view up by at most this much (radians), then pulls in. */
export const CAMERA_MAX_LIFT = MathUtils.degToRad(15);
/** M4.14: rounds of the lift search (the horizontal reach shrinks as the view gets steeper). */
const LIFT_ROUNDS = 2;
/** M4.14: the pull-in builds up over at least this depth (m); next to the target the clearance is ~0. */
const PULL_BLEND_MIN_M = 0.6;
/** M4.14: bisection rounds of the point where the ray meets the ground. */
const PULL_BISECT_ROUNDS = 8;
/** M4.14: rate (1/s) at which the lift and the pull-in are given back. */
export const CAMERA_RELEASE_RATE = 4;
/** M4.14: rate (1/s) at which the camera comes in front of a hill the lift did not clear. */
const PULL_TAKE_RATE = 20;
/** M4.14: below this tilt buildings move the camera, from it on only their roofs fade. */
export const WALL_FREE_PITCH = MathUtils.degToRad(25);
/** M4.14: rate (1/s) at which the camera moves out of the way of a building. */
const WALL_TAKE_RATE = 10;
/** M4.14: the line character → camera starts at the chest and clears a wall by this much (m). */
const CHEST_M = 1.4;
const WALL_CLEARANCE_M = 0.6;
/**
 * M4.14: in front of a wall the camera never comes closer to the character than this (m): with less
 * room behind the character it rises instead and looks down along the wall.
 */
export const WALL_VIEW_M = 4.5;
/** M4.14: the steeper that view, the farther it goes (m, right at the wall), to show the surroundings. */
const WALL_RISE_M = 3.5;
/** M4.14: a camera closer than this (m) looks at the chest instead of the feet (blended in). */
const CLOSE_VIEW_M = 6;
const CLOSE_VIEW_FULL_M = 3;
const CLOSE_VIEW_LIFT_M = 1.1;
/** M6.2 vista: seconds to ease out to the vista and back (the hold is the rest). */
export const VISTA_EASE_IN_S = 1.4;
export const VISTA_EASE_OUT_S = 1.6;

/** M6: the view during a conversation: this share of the player's distance, eased at this rate (1/s). */
export const TALK_CLOSE_UP = 0.86;
const CLOSE_UP_RATE = 5;

/** The camera jumps to a focus farther away than this (m): waystone travel, respawn, GM teleport. */
export const CAMERA_SNAP_M = 30;

/** Ground height at a world point (`WorldScene.heightAt`). */
export type GroundHeight = (x: number, z: number) => number;

/**
 * M4.14: calls `visit` for every solid building on the horizontal ray from (x, z) in the unit
 * direction (dirX, dirZ) with its distance and the world height of its top (`WorldScene`).
 */
export type WallsOnRay = (
  x: number,
  z: number,
  dirX: number,
  dirZ: number,
  reach: number,
  visit: (distance: number, top: number) => void,
) => void;

/**
 * Rig yaw (radians, `CameraRig.currentYaw` convention: 0 = camera south of the target) of a
 * camera LOOKING in heading direction `headingDeg` (0 = towards +z, 90 = towards +x). Pure.
 */
export function yawOfLookHeading(headingDeg: number): number {
  return wrapAngle(((headingDeg - 180) * Math.PI) / 180);
}

/** Weight 0–1–0 of a vista at `elapsedS` of `totalS` (smooth ease in, hold, ease out). Pure. */
export function vistaWeight(elapsedS: number, totalS: number): number {
  if (!(totalS > 0) || elapsedS <= 0 || elapsedS >= totalS) return 0;
  const easeIn = Math.min(VISTA_EASE_IN_S, totalS / 2);
  const easeOut = Math.min(VISTA_EASE_OUT_S, totalS / 2);
  const smooth = (x: number) => x * x * (3 - 2 * x);
  if (elapsedS < easeIn) return smooth(elapsedS / easeIn);
  if (elapsedS > totalS - easeOut) return smooth((totalS - elapsedS) / easeOut);
  return 1;
}

/** Wraps an angle into (-π, π]. */
export function wrapAngle(radians: number): number {
  const turn = Math.PI * 2;
  const wrapped = radians - turn * Math.floor((radians + Math.PI) / turn);
  // floor() maps exactly +π to -π; keep the half-open interval (-π, π].
  return wrapped === -Math.PI ? Math.PI : wrapped;
}

/**
 * Third-person camera that looks at a target (the own character). The player can zoom within
 * limits, orbit the view all the way around the target (M4.2: 360°, no clamp) and tilt it between
 * `minPitch` and `maxPitch` (M4.14: 10°–90°, from looking over the landscape to straight down).
 * Angles are kept wrapped into (-π, π]; the camera position comes from sin/cos, so it moves
 * continuously across the wrap.
 *
 * M4.14 terrain rule (`setGround`): a hill between target and camera first _lifts_ the view (at
 * most `CAMERA_MAX_LIFT`), then _pulls_ the camera in, and the camera always ends above the
 * ground. The lift applies at once (it is continuous), the pull-in within about a tenth of a second
 * (a ridge can cut the ray at once), the release of both is eased slowly (`advance`).
 *
 * M4.14 buildings (`setWalls`, only at a low tilt): the camera looks over a wall that a lift can
 * clear, otherwise it comes in front of it, and rises there when the character stands right at the
 * wall. Eased both ways, because the edge of a house enters the view at once. From `WALL_FREE_PITCH` on only the roofs fade, as before. The player's own tilt and
 * zoom (`currentPitch`, `currentDistance`) never change because of them.
 */
export class CameraRig {
  readonly target = new Vector3();
  private distance: number;
  private yawOffset = 0;
  private pitch: number;
  // M6.2 (W4): terrain clearance and the vista pull-out.
  private ground: GroundHeight | null = null;
  private vista: {
    yaw: number;
    pitch: number;
    distance: number;
    totalS: number;
    elapsedS: number;
  } | null = null;
  /** M4.14: eased remainder of the terrain lift (radians) and pull-in (share of the distance). */
  private heldLift = 0;
  private heldPull = 0;
  /** True until the first `advance` after a new ground or a jump: corrections are taken at once. */
  private fresh = true;
  /** M4.14: eased correction for the buildings between character and camera. */
  private walls: WallsOnRay | null = null;
  private wallLift = 0;
  private wallPull = 0;
  /** M6: share of the distance during a conversation, eased towards its goal. */
  private closeUp = 1;
  private closeUpGoal = 1;
  private readonly wallNeed = { lift: 0, pull: 0 };
  private readonly lookAt = new Vector3();
  /** Pose of the current call: the player's view with the vista blended in, then the terrain rule. */
  private readonly pose = { yaw: 0, pitch: 0, distance: 0, lift: 0, pull: 0 };

  constructor(private readonly options: CameraRigOptions = DEFAULT_CAMERA_RIG) {
    this.distance = MathUtils.clamp(options.distance, options.minDistance, options.maxDistance);
    this.pitch = MathUtils.clamp(options.pitch, options.minPitch, options.maxPitch);
  }

  /** Current tilt above the ground plane (radians, within minPitch…maxPitch). */
  get currentPitch(): number {
    return this.pitch;
  }

  /** Tilts the view by `radians` (positive = steeper, towards top-down), clamped to the limits. */
  tilt(radians: number): void {
    if (!Number.isFinite(radians)) return;
    const { minPitch, maxPitch } = this.options;
    const before = this.pitch;
    this.pitch = MathUtils.clamp(this.pitch + radians, minPitch, maxPitch);
    // The player takes over a part of the lift: the view must not overshoot by it.
    const taken = Math.max(0, this.pitch - before);
    this.heldLift = Math.max(0, this.heldLift - taken);
    this.wallLift = Math.max(0, this.wallLift - taken);
  }

  /** Vertical right-drag: dragging up lowers the view towards the horizon, down makes it steeper. */
  tiltByPixels(dy: number): void {
    this.tilt(dy * this.options.pitchPerPixel);
  }

  /** ↑/↓ held: `direction` -1 (↑, towards the horizon), +1 (↓, steeper) or 0, for `dtS` seconds. */
  tiltByKeys(direction: number, dtS: number): void {
    if (direction === 0 || !(dtS > 0)) return;
    this.tilt(Math.sign(direction) * this.options.pitchPerSecond * dtS);
  }

  /** Back to the default tilt. */
  resetPitch(): void {
    this.pitch = MathUtils.clamp(this.options.pitch, this.options.minPitch, this.options.maxPitch);
  }

  get currentDistance(): number {
    return this.distance;
  }

  /** Current horizontal angle (default yaw plus the player rotation), in (-π, π]. */
  get currentYaw(): number {
    return wrapAngle(this.options.yaw + this.yawOffset);
  }

  /** Player rotation away from the default yaw, in (-π, π]. */
  get currentYawOffset(): number {
    return this.yawOffset;
  }

  /** Positive steps zoom out, negative zoom in; each step scales the distance by 10 %. */
  zoom(steps: number): void {
    if (Number.isFinite(steps)) this.zoomBy(1.1 ** steps);
  }

  /** The distance times `factor`, within the limits (two fingers: `input/pinch.ts`). */
  zoomBy(factor: number): void {
    if (!Number.isFinite(factor)) return;
    const { minDistance, maxDistance } = this.options;
    this.distance = MathUtils.clamp(this.distance * factor, minDistance, maxDistance);
  }

  /** Turns the view by `radians` (positive = counter-clockwise seen from above), any amount. */
  rotate(radians: number): void {
    if (!Number.isFinite(radians)) return;
    this.yawOffset = wrapAngle(this.yawOffset + radians);
  }

  /** Right-drag: dragging to the right turns the view clockwise. */
  rotateByPixels(dx: number): void {
    this.rotate(-dx * this.options.yawPerPixel);
  }

  /** Q/E held: `direction` +1 (Q), -1 (E) or 0, for `dtS` seconds. */
  rotateByKeys(direction: number, dtS: number): void {
    if (direction === 0 || !(dtS > 0)) return;
    this.rotate(Math.sign(direction) * this.options.yawPerSecond * dtS);
  }

  /**
   * M4.6 camera follow (`camera-follow.ts`): eases the yaw towards `targetYaw` along the shortest
   * arc by `smoothingFactor(dtS, rate)` of the remaining difference (frame-rate independent).
   */
  followYaw(targetYaw: number, dtS: number, rate: number): void {
    if (!Number.isFinite(targetYaw) || !(dtS > 0) || !(rate > 0)) return;
    const delta = wrapAngle(targetYaw - this.currentYaw);
    this.rotate(delta * smoothingFactor(dtS, rate));
  }

  /** Back to the default direction. */
  resetYaw(): void {
    this.yawOffset = 0;
  }

  /**
   * M6.2: terrain height for the clearance rule (null = flat world at y 0, the rule is off). The
   * look-at point never sinks below the ground and the camera stays `CAMERA_GROUND_CLEARANCE_M`
   * above the terrain: a hill between target and camera lifts the view, then pulls the camera in.
   */
  setGround(ground: GroundHeight | null): void {
    this.ground = ground;
    this.releaseTerrain();
  }

  /** Forgets the eased remainder of the terrain rule (new ground, jump across the world). */
  private releaseTerrain(): void {
    this.heldLift = 0;
    this.heldPull = 0;
    this.wallLift = 0;
    this.wallPull = 0;
    this.fresh = true;
  }

  /** M4.14: the solid buildings the low view must not end behind (null = none). */
  setWalls(walls: WallsOnRay | null): void {
    this.walls = walls;
    this.wallLift = 0;
    this.wallPull = 0;
  }

  /**
   * M6.2 vista (W5 calls it on the discovery of a `vista` area): eases the view out to
   * `yawDeg` (heading convention, the direction the camera looks), `tiltDeg` above the horizon and
   * `distanceM`, holds it and eases back over `seconds` in total. Player rotation and zoom keep
   * working underneath and win again when the vista ends.
   */
  playVista(yawDeg: number, tiltDeg: number, distanceM: number, seconds: number): void {
    if (![yawDeg, tiltDeg, distanceM, seconds].every(Number.isFinite) || seconds <= 0) return;
    this.vista = {
      yaw: yawOfLookHeading(yawDeg),
      pitch: MathUtils.degToRad(MathUtils.clamp(tiltDeg, 2, 90)),
      distance: Math.max(distanceM, 1),
      totalS: seconds,
      elapsedS: 0,
    };
  }

  /** M6: a step closer while a conversation is on screen; the player's own zoom does not change. */
  setCloseUp(on: boolean): void {
    this.closeUpGoal = on ? TALK_CLOSE_UP : 1;
  }

  /** M6.1: the player wants the view back: the running vista eases out from where it is now. */
  endVista(): void {
    if (!this.vista) return;
    const { elapsedS, totalS } = this.vista;
    const easeIn = Math.min(VISTA_EASE_IN_S, totalS / 2);
    const easeOut = Math.min(VISTA_EASE_OUT_S, totalS / 2);
    if (elapsedS >= totalS - easeOut) return;
    this.vista.elapsedS = totalS - easeOut * Math.min(1, elapsedS / easeIn);
  }

  /**
   * M6.3: the view after an arrival (`arrivals` of content/visuals/world.yaml): the player's own view is
   * set at once, `lookDeg` in the heading convention (90 = east). The player goes on from it.
   */
  setView(lookDeg: number, tiltDeg: number, distanceM: number): void {
    if (![lookDeg, tiltDeg, distanceM].every(Number.isFinite)) return;
    const { minPitch, maxPitch, minDistance, maxDistance } = this.options;
    this.yawOffset = wrapAngle(yawOfLookHeading(lookDeg) - this.options.yaw);
    this.pitch = MathUtils.clamp(MathUtils.degToRad(tiltDeg), minPitch, maxPitch);
    this.distance = MathUtils.clamp(distanceM, minDistance, maxDistance);
    this.vista = null;
    this.releaseTerrain();
  }

  /** Drops a running vista (leaving the world, a new room): it must not go on in the next visit. */
  cancelVista(): void {
    this.vista = null;
  }

  /**
   * Eases the target towards `focus` (`rate` per second, frame-rate independent); a jump beyond
   * `CAMERA_SNAP_M` is taken at once instead of sweeping across the 1 km world.
   */
  followTarget(focus: Vector3, dtS: number, rate: number): void {
    const jump = Math.hypot(focus.x - this.target.x, focus.z - this.target.z);
    if (jump > CAMERA_SNAP_M) {
      this.target.copy(focus);
      this.releaseTerrain();
    } else this.target.lerp(focus, smoothingFactor(dtS, rate));
  }

  /** True while a vista plays. */
  get vistaActive(): boolean {
    return this.vista !== null;
  }

  /**
   * Per frame (the renderer calls it before `apply`): advances the vista and gives back the part
   * of the terrain lift and pull-in that is no longer needed (`CAMERA_RELEASE_RATE`).
   */
  advance(dtS: number): void {
    if (!(dtS > 0)) return;
    if (this.vista) {
      this.vista.elapsedS += dtS;
      if (this.vista.elapsedS >= this.vista.totalS) this.vista = null;
    }
    const rest = this.closeUpGoal - this.closeUp;
    this.closeUp =
      Math.abs(rest) < 1e-3
        ? this.closeUpGoal
        : this.closeUp + rest * smoothingFactor(dtS, CLOSE_UP_RATE);
    const target = this.focusPoint(this.lookAt);
    const pose = this.playerPose();
    const wall = this.neededForWalls(target, pose.yaw, pose.pitch, pose.distance);
    const fresh = this.fresh;
    this.fresh = false;
    this.wallLift = fresh ? wall.lift : towards(this.wallLift, wall.lift, WALL_TAKE_RATE, dtS);
    this.wallPull = fresh ? wall.pull : towards(this.wallPull, wall.pull, WALL_TAKE_RATE, dtS);
    const lift = this.neededLift(target, pose.yaw, pose.pitch, pose.distance);
    this.heldLift = Math.max(lift, towards(this.heldLift, lift, PULL_TAKE_RATE, dtS));
    const pull = this.neededPull(
      target,
      pose.yaw,
      pose.pitch + Math.max(this.heldLift, this.wallLift),
      pose.distance,
    );
    this.heldPull = fresh ? pull : towards(this.heldPull, pull, PULL_TAKE_RATE, dtS);
  }

  /** Look-at point with the ground rule applied (the target, raised onto the terrain). */
  private focusPoint(out: Vector3): Vector3 {
    out.copy(this.target);
    if (this.ground) out.y = Math.max(out.y, this.ground(out.x, out.z));
    return out;
  }

  /** The player's yaw, tilt and distance with a running vista blended in (writes `this.pose`). */
  private playerPose() {
    const pose = this.pose;
    pose.pitch = this.pitch;
    pose.yaw = this.currentYaw;
    pose.distance = this.distance * this.closeUp;
    if (this.vista) {
      const w = vistaWeight(this.vista.elapsedS, this.vista.totalS);
      pose.yaw = wrapAngle(pose.yaw + wrapAngle(this.vista.yaw - pose.yaw) * w);
      pose.pitch += (this.vista.pitch - pose.pitch) * w;
      pose.distance += (this.vista.distance - pose.distance) * w;
    }
    return pose;
  }

  /**
   * M4.14: the extra tilt (0…`CAMERA_MAX_LIFT`, never past 90°) with which every sample of the ray
   * target → camera clears the terrain. The clearance grows along the ray (0 at the target, full at
   * the camera): the target stands on the ground, so a full clearance at the first samples would
   * lift every view.
   */
  private neededLift(target: Vector3, yaw: number, pitch: number, distance: number): number {
    const ground = this.ground;
    if (!ground) return 0;
    const highest = Math.max(pitch, Math.min(pitch + CAMERA_MAX_LIFT, Math.PI / 2));
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    let lifted = pitch;
    for (let round = 0; round < LIFT_ROUNDS; round++) {
      const reach = Math.cos(lifted) * distance;
      // Straight down there is nothing between target and camera.
      if (!(reach > 1e-6)) break;
      let steepest = Number.NEGATIVE_INFINITY;
      for (let i = 1; i <= GROUND_RAY_SAMPLES; i++) {
        const f = i / GROUND_RAY_SAMPLES;
        const r = reach * f;
        const y = ground(target.x + sin * r, target.z + cos * r) + CAMERA_GROUND_CLEARANCE_M * f;
        steepest = Math.max(steepest, (y - target.y) / r);
      }
      lifted = Math.min(Math.max(lifted, Math.atan(steepest)), highest);
    }
    return lifted - pitch;
  }

  /**
   * M4.14: the share of the distance (0…1) to pull the camera in for a hill the lift did not clear.
   * A sample whose ray only runs into its clearance pulls by how deep it runs in (nothing at the
   * edge, up to the sample when the ray meets the ground there); from the first sample below the
   * ground on, the meeting point itself is refined by bisection. So the camera does not jump from
   * sample to sample when the character walks along a cliff.
   */
  private neededPull(target: Vector3, yaw: number, pitch: number, distance: number): number {
    const ground = this.ground;
    if (!ground || !(distance > 0)) return 0;
    const reach = Math.cos(pitch) * distance;
    const height = Math.sin(pitch) * distance;
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    /** 0 = the ray at share `f` clears the ground, 1 = it runs along it (or below). */
    const depthAt = (f: number) => {
      const r = reach * f;
      const below = ground(target.x + sin * r, target.z + cos * r) - (target.y + height * f);
      const clear = CAMERA_GROUND_CLEARANCE_M * f;
      return (below + clear) / Math.max(clear, PULL_BLEND_MIN_M);
    };
    let share = 1;
    for (let i = 1; i <= GROUND_RAY_SAMPLES; i++) {
      const f = i / GROUND_RAY_SAMPLES;
      const depth = depthAt(f);
      if (depth <= 0) continue;
      if (depth < 1) {
        share = Math.min(share, 1 - (1 - f) * depth);
        continue;
      }
      let low = (i - 1) / GROUND_RAY_SAMPLES;
      let high = f;
      for (let round = 0; round < PULL_BISECT_ROUNDS; round++) {
        const mid = (low + high) / 2;
        if (depthAt(mid) < 1) low = mid;
        else high = mid;
      }
      share = Math.min(share, low);
      break;
    }
    // Never closer than 2 m (or the whole distance when that is shorter).
    return 1 - Math.max(share, Math.min(2 / distance, 1));
  }

  /**
   * M4.14: lift (radians) and pull-in (share of the distance) that keep the buildings between the
   * character and the camera out of the view: over those a lift of `CAMERA_MAX_LIFT` clears, in
   * front of the nearest other one. With less than `WALL_VIEW_M` of room there the camera keeps at
   * least that distance and rises, up to the top view, so it never stands behind or inside the wall. Nothing from `WALL_FREE_PITCH` on (the switch is eased by
   * `advance`; a half-way correction would leave the camera inside the house).
   */
  private neededForWalls(target: Vector3, yaw: number, pitch: number, distance: number) {
    const need = this.wallNeed;
    need.lift = 0;
    need.pull = 0;
    // A vista shows the landscape from far away; its framing stays as authored.
    if (!this.walls || pitch >= WALL_FREE_PITCH || !(distance > 0) || this.vista) return need;
    const steepest = pitch + CAMERA_MAX_LIFT;
    const reach = Math.cos(pitch) * distance;
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    let free = reach;
    let lifted = pitch;
    const tiltOver = (r: number, top: number) =>
      Math.atan(CHEST_M / reach + (top + WALL_CLEARANCE_M - target.y - CHEST_M) / r);
    this.walls(target.x, target.z, sin, cos, reach, (r, top) => {
      // Right at the wall half of the gap is kept: always in front of its face.
      if (tiltOver(r, top) > steepest) free = Math.min(free, r - Math.min(WALL_CLEARANCE_M, r / 2));
    });
    this.walls(target.x, target.z, sin, cos, reach, (r, top) => {
      const tilt = tiltOver(r, top);
      if (r < free && tilt <= steepest) lifted = Math.max(lifted, tilt);
    });
    let share = free / reach;
    const room = Math.min(free / WALL_VIEW_M, 1);
    const closest = Math.min(WALL_VIEW_M + WALL_RISE_M * (1 - room), distance);
    if (share * distance < closest) {
      share = closest / distance;
      lifted = Math.max(lifted, Math.acos(Math.min(free / closest, 1)));
    }
    need.lift = lifted - pitch;
    need.pull = 1 - share;
    return need;
  }

  /** Yaw, tilt, distance and the applied terrain corrections of this frame (writes `this.pose`). */
  private viewPose(target: Vector3) {
    const pose = this.playerPose();
    const { yaw, pitch, distance } = pose;
    pose.lift = Math.max(
      this.neededLift(target, yaw, pitch, distance),
      Math.min(Math.max(this.heldLift, this.wallLift), Math.max(0, Math.PI / 2 - pitch)),
    );
    pose.pitch += pose.lift;
    pose.pull = Math.max(
      this.fresh ? this.neededPull(target, yaw, pose.pitch, distance) : this.heldPull,
      this.wallPull,
    );
    pose.distance *= 1 - pose.pull;
    // Pulled in close, a view centred on the feet would cut off the head.
    if (pose.pull > 0) {
      const close = (CLOSE_VIEW_M - pose.distance) / (CLOSE_VIEW_M - CLOSE_VIEW_FULL_M);
      target.y += CLOSE_VIEW_LIFT_M * MathUtils.clamp(close, 0, 1) * Math.min(1, pose.pull * 5);
    }
    return pose;
  }

  /** Camera position for the current target, distance, yaw and tilt (pure for a given state). */
  position(out = new Vector3()): Vector3 {
    const target = this.focusPoint(this.lookAt);
    const { yaw, pitch, distance } = this.viewPose(target);
    const horizontal = Math.cos(pitch) * distance;
    out.set(
      target.x + Math.sin(yaw) * horizontal,
      target.y + Math.sin(pitch) * distance,
      target.z + Math.cos(yaw) * horizontal,
    );
    if (this.ground) {
      out.y = Math.max(out.y, this.ground(out.x, out.z) + CAMERA_GROUND_CLEARANCE_M);
    }
    return out;
  }

  apply(camera: PerspectiveCamera): void {
    this.position(camera.position);
    // M4.14: the exact up vector of this yaw and tilt (`position` left them in `pose`). It equals
    // the world up in the picture below 90° and keeps the top view stable: at 90° the top of the
    // screen is the direction the camera looks.
    const { yaw, pitch } = this.pose;
    const forward = Math.sin(pitch);
    camera.up.set(-Math.sin(yaw) * forward, Math.cos(pitch), -Math.cos(yaw) * forward);
    camera.lookAt(this.lookAt);
  }
}

/** `value` moved towards `needed`: up at `takeRate`, back at the release rate. */
function towards(value: number, needed: number, takeRate: number, dtS: number): number {
  const rate = needed > value ? takeRate : CAMERA_RELEASE_RATE;
  const next = value + (needed - value) * smoothingFactor(dtS, rate);
  return Math.abs(needed - next) < 1e-5 ? needed : next;
}
