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

/** M6.2: the clearance the view keeps above the terrain (m, M6.2 §11.8); nearer the ground pushes it away. */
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
/** M4.14: rate (1/s) at which the correction for a building is given back. */
export const CAMERA_RELEASE_RATE = 4;
/** Seconds in which the view rises over a hill, comes in front of one and gives either back. */
const HILL_TAKE_S = 0.16;
const HILL_PULL_S = 0.13;
const HILL_RELEASE_S = 0.45;
/** The eased tilt rests this little below the view of the player (radians), so it answers a hill at once. */
const HILL_READY = MathUtils.degToRad(0.6);
/** The lowest tilt a hill can ask for (radians): below it there is nothing to rise over. */
const HILL_LOWEST = 0;
/** The camera itself is never nearer to the ground than this (m), whatever the eased rules say. */
export const CAMERA_HARD_CLEARANCE_M = 0.6;
/**
 * The same around the camera: its picture begins half a metre in front of it (`near`), so ground beside it would be cut open
 * and the player would look through the hill.
 */
const EYE_ROOM_M = 0.75;
const EYE_DIRECTIONS = 8;
/**
 * Ground that would lift the camera by more than this is a cliff: the camera comes in front of it at once instead of being
 * thrown on top of it (at least this many metres, or this share of the distance).
 */
const CLIMB_M = 1;
const CLIMB_SHARE = 0.1;
/** Seconds of running in which a cliff that will reach the camera is answered ahead. */
const CLIFF_AHEAD_S = 0.35;
/** Seconds in which the camera comes forward when land really hides the character. */
const HIDDEN_PULL_S = 0.05;
/** From `CAMERA_GROUND_CLEARANCE_M` down the ground pushes it up, ever harder. */
const PUSH_M = CAMERA_GROUND_CLEARANCE_M - CAMERA_HARD_CLEARANCE_M;
/** A hill is judged by the ground this far around every sample of the view ray (m), not by single bumps. */
const HILL_CALM_M = 1.2;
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

/** Rate (1/s) at which the view follows the own character over the ground. */
export const TARGET_FOLLOW_RATE = 6;
/** The same up and down: the nearer the view, the calmer (at `minDistance` and from `CALM_FAR_M` on). */
const RISE_RATE: readonly [near: number, far: number] = [5, 6];
/** The height of the view is that of the ground around the feet, not of the bump under them: this far around (m). */
const CALM_REACH_M: readonly [near: number, far: number] = [4, 2.5];
const CALM_FAR_M = 40;
/** Where the ground around the feet is asked: directions, and shares of the reach with their weights. */
const CALM_DIRECTIONS = 8;
const CALM_RINGS: readonly (readonly [share: number, weight: number])[] = [
  [0.33, 0.9],
  [0.66, 0.65],
  [1, 0.35],
];
/** Ground steeper than this from the feet is another place (below a battlement, on a cliff) and does not count. */
const CALM_SLOPE: readonly [counts: number, gone: number] = [0.55, 0.85];
const CALM_STEP_M: readonly [counts: number, gone: number] = [0.3, 0.6];
/** The view never sinks deeper than this below the ground it looks at, and jumps when it is this far off (m). */
const SINK_M = 0.6;
const RISE_SNAP_M = 6;

/** The camera jumps to a focus farther away than this (m): waystone travel, respawn, GM teleport. */
export const CAMERA_SNAP_M = 30;

/** A view of the target: angles in radians, distance in metres. */
interface ViewPose {
  yaw: number;
  pitch: number;
  distance: number;
}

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
 * ground. Both are eased like a spring (`advance`): what is eased is the lowest tilt the land allows, so
 * a player who drags the view down simply stops there.
 *
 * Nothing here follows a single bump (docs/modules/client-camera.md): the view looks at the height of the
 * ground around the character, and up and down it moves on its own, calmer the nearer it is.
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
  /** What the feet stand on, with the floors of the map (`setFooting`). */
  private footing: GroundHeight | null = null;
  /** The lowest tilt the land allows (radians) and the pull-in (share of the distance), both eased. */
  private readonly lowest = { value: HILL_LOWEST, speed: 0 };
  private readonly heldPull = { value: 0, speed: 0 };
  /** The point of the last frame and the one the character runs to (`CLIFF_AHEAD_S`). */
  private readonly last = new Vector3();
  private readonly ahead = new Vector3();
  /** What the land asks for now, before it is eased, and the pitch of the view it was eased for (radians). */
  private asked = HILL_LOWEST;
  private easedAt = 0;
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
  private readonly pose: ViewPose & { lift: number; pull: number } = {
    yaw: 0,
    pitch: 0,
    distance: 0,
    lift: 0,
    pull: 0,
  };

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
    if (!this.vista) this.lowerTo(this.easedAt + this.pitch - before);
    this.wallLift = Math.max(0, this.wallLift - taken);
  }

  /** The view goes down to `pitch`: at once, as far as the land allows; only what the land asked for is eased. */
  private lowerTo(pitch: number): void {
    const down = this.easedAt - pitch;
    if (down > 0) this.lowest.value = Math.max(this.asked, this.lowest.value - down);
    this.easedAt = pitch;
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
   * look-at point never sinks deep below the ground and a hill between target and camera lifts the view,
   * then pulls the camera in. From `CAMERA_GROUND_CLEARANCE_M` down the ground pushes the camera away; nearer
   * than `CAMERA_HARD_CLEARANCE_M` to any ground around it it never comes.
   */
  setGround(ground: GroundHeight | null): void {
    this.ground = ground;
    this.releaseTerrain();
  }

  /** What the feet of the character stand on: the land with the floors of the map over it. */
  setFooting(footing: GroundHeight | null): void {
    this.footing = footing;
  }

  /** Forgets the eased remainder of the terrain rule (new ground, jump across the world). */
  private releaseTerrain(): void {
    this.lowest.value = HILL_LOWEST;
    this.lowest.speed = 0;
    this.heldPull.value = 0;
    this.heldPull.speed = 0;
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
   * `CAMERA_SNAP_M` is taken at once instead of sweeping across the 1 km world. Up and down it follows the
   * ground around the feet (`calmHeight`) at its own rate.
   */
  followTarget(focus: Vector3, dtS: number, rate: number): void {
    const jump = Math.hypot(focus.x - this.target.x, focus.z - this.target.z);
    const near = this.nearness();
    const y = this.calmHeight(focus, near);
    if (jump > CAMERA_SNAP_M) {
      this.target.set(focus.x, y, focus.z);
      this.releaseTerrain();
      return;
    }
    const share = smoothingFactor(dtS, rate);
    this.target.x += (focus.x - this.target.x) * share;
    this.target.z += (focus.z - this.target.z) * share;
    if (Math.abs(y - this.target.y) > RISE_SNAP_M) this.target.y = y;
    else {
      const rise = (rate * MathUtils.lerp(RISE_RATE[1], RISE_RATE[0], near)) / TARGET_FOLLOW_RATE;
      this.target.y += (y - this.target.y) * smoothingFactor(dtS, rise);
    }
  }

  /** 1 = as near as the view goes, 0 = from `CALM_FAR_M` on. */
  private nearness(): number {
    const { minDistance } = this.options;
    return 1 - MathUtils.smoothstep(this.distance, minDistance, CALM_FAR_M);
  }

  /**
   * The height the view keeps to: the ground around the feet, weighed. Every place counts by how it can be
   * walked to from them, so on a battlement or beside a cliff only the own floor does.
   */
  private calmHeight(focus: Vector3, near: number): number {
    const footing = this.footing ?? this.ground;
    if (!footing) return focus.y;
    const reach = MathUtils.lerp(CALM_REACH_M[1], CALM_REACH_M[0], near);
    let sum = 0;
    let weights = 1;
    for (const [share, weight] of CALM_RINGS) {
      const r = reach * share;
      const counts = CALM_STEP_M[0] + CALM_SLOPE[0] * r;
      const gone = CALM_STEP_M[1] + CALM_SLOPE[1] * r;
      for (let i = 0; i < CALM_DIRECTIONS; i++) {
        const angle = ((i + share) * Math.PI * 2) / CALM_DIRECTIONS;
        const up = footing(focus.x + Math.sin(angle) * r, focus.z + Math.cos(angle) * r) - focus.y;
        sum += weight * up * (1 - MathUtils.smoothstep(Math.abs(up), counts, gone));
        weights += weight;
      }
    }
    return focus.y + sum / weights;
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
    const lowest = this.lowestTilt(target, pose.yaw, pose.pitch, pose.distance);
    this.asked = lowest;
    this.lowerTo(pose.pitch);
    const ready = pose.pitch - HILL_READY;
    if (fresh) settle(this.lowest, lowest);
    else if (this.lowest.value < ready) settle(this.lowest, ready);
    if (!fresh) spring(this.lowest, lowest, HILL_TAKE_S, HILL_RELEASE_S, dtS);
    // While it is still rising it comes in front of the hill as well: the character stays in view.
    pose.pitch += Math.max(this.hillLift(pose.pitch), this.wallLift);
    this.easePull(target, pose, fresh, dtS);
    this.last.copy(target);
  }

  /** Eases the pull-in of a view whose tilt is settled; what must not wait (a cliff, a hidden character) does not. */
  private easePull(target: Vector3, view: ViewPose, fresh: boolean, dtS: number): void {
    let pull = this.neededPull(target, view.yaw, view.pitch, view.distance);
    if (fresh) settle(this.heldPull, pull);
    else {
      const soon = CLIFF_AHEAD_S / dtS;
      this.ahead.copy(target);
      this.ahead.x += (target.x - this.last.x) * soon;
      this.ahead.z += (target.z - this.last.z) * soon;
      pull = Math.max(pull, this.pullOutOfLand(this.ahead, view, 0));
      const held = Math.max(this.heldPull.value, this.wallPull);
      const free = this.freeOfLand(target, view, held);
      if (free < 1) pull = Math.max(pull, 1 - (1 - held) * free);
      spring(this.heldPull, pull, free < 1 ? HIDDEN_PULL_S : HILL_PULL_S, HILL_RELEASE_S, dtS);
    }
    const out = this.pullOutOfLand(target, view, Math.max(this.heldPull.value, this.wallPull));
    if (out > this.heldPull.value) settle(this.heldPull, out);
  }

  /** The share of the way from the chest to a camera pulled in by `held` that is free of land (1 = all of it). */
  private freeOfLand(target: Vector3, { yaw, pitch, distance }: ViewPose, held: number): number {
    const ground = this.ground;
    if (!ground) return 1;
    const reach = Math.cos(pitch) * distance * (1 - held);
    const height = Math.sin(pitch) * distance * (1 - held) - CHEST_M;
    for (let i = 1; i < GROUND_RAY_SAMPLES; i++) {
      const f = i / GROUND_RAY_SAMPLES;
      const land = ground(
        target.x + Math.sin(yaw) * reach * f,
        target.z + Math.cos(yaw) * reach * f,
      );
      if (land > target.y + CHEST_M + height * f) return (i - 1) / GROUND_RAY_SAMPLES;
    }
    return 1;
  }

  /** The highest ground right around the camera (m). */
  private groundAround(ground: GroundHeight, x: number, z: number): number {
    let highest = ground(x, z);
    for (let i = 0; i < EYE_DIRECTIONS; i++) {
      const angle = (i * Math.PI * 2) / EYE_DIRECTIONS;
      const side = ground(x + Math.sin(angle) * EYE_ROOM_M, z + Math.cos(angle) * EYE_ROOM_M);
      highest = Math.max(highest, side);
    }
    return highest;
  }

  /**
   * The pull-in (share of the distance) that brings a camera inside a cliff to the nearest place in front of it, or `held`
   * when it stands free.
   */
  private pullOutOfLand(target: Vector3, { yaw, pitch, distance }: ViewPose, held: number): number {
    const ground = this.ground;
    if (!ground || !(distance > 0)) return held;
    const reach = Math.cos(pitch) * distance;
    const height = Math.sin(pitch) * distance;
    const climb = Math.max(CLIMB_M, CLIMB_SHARE * distance);
    const inside = (f: number) => {
      const x = target.x + Math.sin(yaw) * reach * f;
      const z = target.z + Math.cos(yaw) * reach * f;
      const lowest = this.groundAround(ground, x, z) + CAMERA_HARD_CLEARANCE_M;
      return lowest - (target.y + height * f) > climb;
    };
    const nearest = Math.min(2 / distance, 1);
    let high = 1 - held;
    if (high <= nearest || !inside(high)) return held;
    let low = high;
    while (low > nearest && inside(low)) {
      high = low;
      low = Math.max(nearest, low - 1 / GROUND_RAY_SAMPLES);
    }
    for (let round = 0; round < PULL_BISECT_ROUNDS; round++) {
      const mid = (low + high) / 2;
      if (inside(mid)) high = mid;
      else low = mid;
    }
    return 1 - low;
  }

  /** Look-at point with the ground rule applied: never deep under the ground. */
  private focusPoint(out: Vector3): Vector3 {
    out.copy(this.target);
    if (this.ground) out.y = Math.max(out.y, this.ground(out.x, out.z) - SINK_M);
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

  /** How much the eased rule for hills tilts a view of this pitch up (0…`CAMERA_MAX_LIFT`, never past 90°). */
  private hillLift(pitch: number, lowest = this.lowest.value): number {
    return MathUtils.clamp(lowest - pitch, 0, Math.min(CAMERA_MAX_LIFT, Math.PI / 2 - pitch));
  }

  /** Height of the ground around a sample of the view ray: one bump is no hill. */
  private hillAt(ground: GroundHeight, x: number, z: number, sin: number, cos: number): number {
    const m = HILL_CALM_M;
    return (
      (ground(x, z) * 2 +
        ground(x + sin * m, z + cos * m) +
        ground(x - sin * m, z - cos * m) +
        ground(x + cos * m, z - sin * m) +
        ground(x - cos * m, z + sin * m)) /
      6
    );
  }

  /**
   * M4.14: the lowest tilt with which every sample of the ray target → camera clears the terrain. The
   * clearance grows along the ray (0 at the target, full at the camera): the target stands on the ground, so
   * a full clearance at the first samples would lift every view.
   */
  private lowestTilt(target: Vector3, yaw: number, pitch: number, distance: number): number {
    const ground = this.ground;
    if (!ground) return HILL_LOWEST;
    const highest = Math.min(pitch + CAMERA_MAX_LIFT, Math.PI / 2);
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    let tilt = HILL_LOWEST;
    for (let round = 0; round < LIFT_ROUNDS; round++) {
      const reach = Math.cos(Math.min(Math.max(pitch, tilt), highest)) * distance;
      // Straight down there is nothing between target and camera.
      if (!(reach > 1e-6)) break;
      let steepest = Number.NEGATIVE_INFINITY;
      for (let i = 1; i <= GROUND_RAY_SAMPLES; i++) {
        const f = i / GROUND_RAY_SAMPLES;
        const r = reach * f;
        const y =
          this.hillAt(ground, target.x + sin * r, target.z + cos * r, sin, cos) +
          CAMERA_GROUND_CLEARANCE_M * f;
        // Right at the feet a hand of ground is no hill either.
        steepest = Math.max(steepest, (y - target.y) / Math.max(r, HILL_CALM_M));
      }
      // The steeper view of the next round is shorter: what the first one ran into still counts.
      tilt = Math.max(tilt, Math.atan(steepest));
    }
    return Math.min(tilt, highest);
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
      const land = this.hillAt(ground, target.x + sin * r, target.z + cos * r, sin, cos);
      const below = land - (target.y + height * f);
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
    const lowest = this.fresh ? this.lowestTilt(target, yaw, pitch, distance) : this.lowest.value;
    const walls = Math.min(this.wallLift, Math.max(0, Math.PI / 2 - pitch));
    pose.lift = Math.max(this.hillLift(pitch, lowest), walls);
    pose.pitch += pose.lift;
    pose.pull = Math.max(
      this.fresh ? this.neededPull(target, yaw, pose.pitch, distance) : this.heldPull.value,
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
      const ground = this.hillAt(this.ground, out.x, out.z, Math.sin(yaw), Math.cos(yaw));
      const short = (CAMERA_GROUND_CLEARANCE_M - (out.y - ground)) / PUSH_M;
      if (short > 0) out.y = ground + CAMERA_HARD_CLEARANCE_M + PUSH_M * Math.exp(-short);
      out.y = Math.max(
        out.y,
        this.groundAround(this.ground, out.x, out.z) + CAMERA_HARD_CLEARANCE_M,
      );
    }
    return out;
  }

  /** The point the last `position` looked at. */
  lookedAt(out = new Vector3()): Vector3 {
    return out.copy(this.lookAt);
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

interface Eased {
  value: number;
  speed: number;
}

function settle(eased: Eased, goal: number): void {
  eased.value = goal;
  eased.speed = 0;
}

/**
 * A critically damped spring: it reaches `goal` in about twice `takeS` (upwards) or `releaseS`, starts and
 * ends without a jerk and never swings past it. Exact for any length of a frame.
 */
function spring(eased: Eased, goal: number, takeS: number, releaseS: number, dtS: number): void {
  const pace = 1 / (goal > eased.value ? takeS : releaseS);
  const gap = eased.value - goal;
  const push = eased.speed + pace * gap;
  const fade = Math.exp(-pace * dtS);
  eased.value = goal + (gap + push * dtS) * fade;
  eased.speed = (eased.speed - pace * push * dtS) * fade;
}
