import { MathUtils, Vector3, type PerspectiveCamera } from 'three';

export interface CameraRigOptions {
  /** Default horizontal angle around the target in radians (0 = camera south of the target, looking north). */
  yaw: number;
  /** Largest rotation away from the default yaw, either way (radians). */
  maxYawOffset: number;
  /** Angle above the ground plane in radians. */
  pitch: number;
  minDistance: number;
  maxDistance: number;
  distance: number;
  /** Rotation per pixel of right-drag (radians). */
  yawPerPixel: number;
  /** Rotation speed while Q/E is held (radians per second). */
  yawPerSecond: number;
}

/** Angled third-person view in the spirit of classic tab-target MMOs (M2 §7.1). */
export const DEFAULT_CAMERA_RIG: CameraRigOptions = {
  yaw: MathUtils.degToRad(45),
  maxYawOffset: MathUtils.degToRad(75),
  pitch: MathUtils.degToRad(45),
  minDistance: 10,
  maxDistance: 40,
  distance: 22,
  yawPerPixel: MathUtils.degToRad(0.3),
  yawPerSecond: MathUtils.degToRad(90),
};

/**
 * Third-person camera that looks at a target (the own character) from a fixed pitch. The player
 * can zoom within limits and turn the view a limited amount around the default direction.
 */
export class CameraRig {
  readonly target = new Vector3();
  private distance: number;
  private yawOffset = 0;

  constructor(private readonly options: CameraRigOptions = DEFAULT_CAMERA_RIG) {
    this.distance = MathUtils.clamp(options.distance, options.minDistance, options.maxDistance);
  }

  get currentDistance(): number {
    return this.distance;
  }

  /** Current horizontal angle (default yaw plus the clamped player rotation). */
  get currentYaw(): number {
    return this.options.yaw + this.yawOffset;
  }

  /** Player rotation away from the default yaw, in [-maxYawOffset, maxYawOffset]. */
  get currentYawOffset(): number {
    return this.yawOffset;
  }

  /** Positive steps zoom out, negative zoom in; each step scales the distance by 10 %. */
  zoom(steps: number): void {
    if (!Number.isFinite(steps)) return;
    const { minDistance, maxDistance } = this.options;
    this.distance = MathUtils.clamp(this.distance * 1.1 ** steps, minDistance, maxDistance);
  }

  /** Turns the view by `radians` (positive = counter-clockwise seen from above), clamped. */
  rotate(radians: number): void {
    if (!Number.isFinite(radians)) return;
    const max = this.options.maxYawOffset;
    this.yawOffset = MathUtils.clamp(this.yawOffset + radians, -max, max);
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

  /** Back to the default direction. */
  resetYaw(): void {
    this.yawOffset = 0;
  }

  /** Camera position for the current target, distance and yaw. */
  position(out = new Vector3()): Vector3 {
    const { pitch } = this.options;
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
