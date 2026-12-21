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

  /** Camera position for the current target, distance, yaw and tilt. */
  position(out = new Vector3()): Vector3 {
    const pitch = this.pitch;
    const yaw = this.currentYaw;
    const horizontal = Math.cos(pitch) * this.distance;
    return out.set(
      this.target.x + Math.sin(yaw) * horizontal,
      this.target.y + Math.sin(pitch) * this.distance,
      this.target.z + Math.cos(yaw) * horizontal,
    );
  }

  apply(camera: PerspectiveCamera): void {
    this.position(camera.position);
    camera.lookAt(this.target);
  }
}
