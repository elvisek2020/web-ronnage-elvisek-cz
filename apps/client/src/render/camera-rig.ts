import { MathUtils, Vector3, type PerspectiveCamera } from 'three';

export interface CameraRigOptions {
  /** Horizontal angle around the target in radians (0 = looking along -Z). */
  yaw: number;
  /** Angle above the ground plane in radians. */
  pitch: number;
  minDistance: number;
  maxDistance: number;
  distance: number;
}

/** Angled third-person view in the spirit of classic tab-target MMOs. */
export const DEFAULT_CAMERA_RIG: CameraRigOptions = {
  yaw: MathUtils.degToRad(45),
  pitch: MathUtils.degToRad(50),
  minDistance: 10,
  maxDistance: 40,
  distance: 22,
};

/**
 * Fixed-angle camera that looks at a target from above and behind. In M0 the player can only
 * zoom within limits; following the character and rotating come with movement (M2).
 */
export class CameraRig {
  readonly target = new Vector3();
  private distance: number;

  constructor(private readonly options: CameraRigOptions = DEFAULT_CAMERA_RIG) {
    this.distance = MathUtils.clamp(options.distance, options.minDistance, options.maxDistance);
  }

  get currentDistance(): number {
    return this.distance;
  }

  /** Positive steps zoom out, negative zoom in; each step scales the distance by 10 %. */
  zoom(steps: number): void {
    const { minDistance, maxDistance } = this.options;
    this.distance = MathUtils.clamp(this.distance * 1.1 ** steps, minDistance, maxDistance);
  }

  /** Camera position for the current target and distance. */
  position(out = new Vector3()): Vector3 {
    const { yaw, pitch } = this.options;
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
