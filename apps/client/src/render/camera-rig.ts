import { MathUtils, Vector3, type PerspectiveCamera } from 'three';
import { smoothingFactor } from './smoothing';

export interface CameraRigOptions {
  /** Default horizontal angle around the target in radians (0 = camera south of the target, looking north). */
  yaw: number;
  /** Default angle above the ground plane in radians. */
  pitch: number;
  /** Tilt limits (radians): low = look over the landscape, high = almost straight down. */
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
  // 20°–89°: exactly 90° would make lookAt degenerate (view direction parallel to the up vector).
  minPitch: MathUtils.degToRad(20),
  maxPitch: MathUtils.degToRad(89),
  minDistance: 10,
  maxDistance: 40,
  distance: 22,
  yawPerPixel: MathUtils.degToRad(0.3),
  yawPerSecond: MathUtils.degToRad(90),
  pitchPerPixel: MathUtils.degToRad(0.25),
  pitchPerSecond: MathUtils.degToRad(45),
};

/** M6.2: the camera never goes lower than this above the terrain (m, M6.2 §11.8). */
export const CAMERA_GROUND_CLEARANCE_M = 1.5;
/** M6.2: samples along the view ray when checking the terrain between target and camera. */
const GROUND_RAY_SAMPLES = 12;
/** M6.2 vista: seconds to ease out to the vista and back (the hold is the rest). */
export const VISTA_EASE_IN_S = 1.4;
export const VISTA_EASE_OUT_S = 1.6;

/** The camera jumps to a focus farther away than this (m): waystone travel, respawn, GM teleport. */
export const CAMERA_SNAP_M = 30;

/** Ground height at a world point (`WorldScene.heightAt`). */
export type GroundHeight = (x: number, z: number) => number;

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
 * `minPitch` and `maxPitch` (20°–89°: from looking over the landscape to almost straight down).
 * Angles are kept wrapped into (-π, π]; the camera position comes from sin/cos, so it moves
 * continuously across the wrap.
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
  private readonly lookAt = new Vector3();
  private readonly probe = new Vector3();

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
    this.pitch = MathUtils.clamp(this.pitch + radians, minPitch, maxPitch);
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
    if (!Number.isFinite(steps)) return;
    const { minDistance, maxDistance } = this.options;
    this.distance = MathUtils.clamp(this.distance * 1.1 ** steps, minDistance, maxDistance);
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
   * above the terrain: a hill between target and camera pulls the camera in along the view ray.
   */
  setGround(ground: GroundHeight | null): void {
    this.ground = ground;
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
      pitch: MathUtils.degToRad(MathUtils.clamp(tiltDeg, 2, 89)),
      distance: Math.max(distanceM, 1),
      totalS: seconds,
      elapsedS: 0,
    };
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
    if (jump > CAMERA_SNAP_M) this.target.copy(focus);
    else this.target.lerp(focus, smoothingFactor(dtS, rate));
  }

  /** True while a vista plays. */
  get vistaActive(): boolean {
    return this.vista !== null;
  }

  /** Per frame (the renderer calls it before `apply`): advances the vista. */
  advance(dtS: number): void {
    if (!this.vista || !(dtS > 0)) return;
    this.vista.elapsedS += dtS;
    if (this.vista.elapsedS >= this.vista.totalS) this.vista = null;
  }

  /** Look-at point with the ground rule applied (the target, raised onto the terrain). */
  private focusPoint(out: Vector3): Vector3 {
    out.copy(this.target);
    if (this.ground) out.y = Math.max(out.y, this.ground(out.x, out.z));
    return out;
  }

  /** Camera position for the current target, distance, yaw and tilt. */
  position(out = new Vector3()): Vector3 {
    let pitch = this.pitch;
    let yaw = this.currentYaw;
    let distance = this.distance;
    if (this.vista) {
      const w = vistaWeight(this.vista.elapsedS, this.vista.totalS);
      yaw = wrapAngle(yaw + wrapAngle(this.vista.yaw - yaw) * w);
      pitch += (this.vista.pitch - pitch) * w;
      distance += (this.vista.distance - distance) * w;
    }
    const target = this.focusPoint(this.lookAt);
    const horizontal = Math.cos(pitch) * distance;
    out.set(
      target.x + Math.sin(yaw) * horizontal,
      target.y + Math.sin(pitch) * distance,
      target.z + Math.cos(yaw) * horizontal,
    );
    const ground = this.ground;
    if (!ground) return out;
    // A hill between the target and the camera: pull in to the last clear sample of the ray. The
    // clearance grows along the ray (0 at the target, full at the camera): the target stands on
    // the ground, so a full clearance at the first samples would pull every camera in to its feet.
    const clear = CAMERA_GROUND_CLEARANCE_M;
    for (let i = 1; i <= GROUND_RAY_SAMPLES; i++) {
      const f = i / GROUND_RAY_SAMPLES;
      this.probe.lerpVectors(target, out, f);
      if (this.probe.y < ground(this.probe.x, this.probe.z) + clear * f) {
        const back = Math.max((i - 1) / GROUND_RAY_SAMPLES, Math.min(2 / distance, 1));
        out.lerpVectors(target, out, back);
        break;
      }
    }
    out.y = Math.max(out.y, ground(out.x, out.z) + clear);
    return out;
  }

  apply(camera: PerspectiveCamera): void {
    this.position(camera.position);
    camera.lookAt(this.focusPoint(this.lookAt));
  }
}
