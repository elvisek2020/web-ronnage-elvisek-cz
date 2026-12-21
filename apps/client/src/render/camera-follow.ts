/**
 * M4.6 (docs/milestones/M4.6.md §7.6, ADR 0022 §7): the camera eases behind the character while it
 * moves forward (or diagonally forward) with the movement keys. Pure (time comes in as `dtS`):
 *
 * - only when the setting is on (`camera.autoFollow`), the character steers with a forward
 *   component, and the player neither turns the camera now nor did so in the last
 *   `CAMERA_FOLLOW_GRACE_S` (the player's own rotation always wins);
 * - desired yaw = steering heading + π (the camera behind the figure, `CameraRig.currentYaw`
 *   convention), eased along the shortest arc at `CAMERA_FOLLOW_RATE`;
 * - inside the dead zone of `CAMERA_FOLLOW_DEAD_ZONE` nothing moves (no endless tiny corrections).
 *
 * The follow rotation never changes the steering heading: `SteerController` latches the yaw only
 * when the held keys change or the player rotates.
 */
import { wrapAngle } from './camera-rig';

/** Seconds after the player's last own rotation before the camera follows again. */
export const CAMERA_FOLLOW_GRACE_S = 1;
/** Easing rate of the follow rotation (1/s, `smoothingFactor`). */
export const CAMERA_FOLLOW_RATE = 2.5;
/** Yaw differences below this (radians, 2°) are left alone. */
export const CAMERA_FOLLOW_DEAD_ZONE = (2 * Math.PI) / 180;

/** What the steering tells the camera (null = not steering). */
export interface CameraFollowIntent {
  /** Steering heading (radians, `PlayerState.heading` convention). */
  heading: number;
  /** The held keys have a forward component. */
  forward: boolean;
}

export interface CameraFollowFrame {
  dtS: number;
  /** Setting `camera.autoFollow`. */
  enabled: boolean;
  follow: CameraFollowIntent | null;
  /** The player turns the camera now (drag or Q/E/←/→). */
  userRotating: boolean;
  /** `CameraRig.currentYaw`. */
  currentYaw: number;
}

/** Yaw the camera should look from to sit behind a figure facing `heading`. */
export function behindYaw(heading: number): number {
  return wrapAngle(heading + Math.PI);
}

export class CameraFollow {
  /** Seconds since the player last rotated the camera (starts "long ago"). */
  private sinceUserS = Number.POSITIVE_INFINITY;

  /** The yaw to ease towards this frame, or null to leave the camera alone. */
  update(frame: CameraFollowFrame): number | null {
    if (frame.userRotating) this.sinceUserS = 0;
    else if (frame.dtS > 0) this.sinceUserS += frame.dtS;
    if (!frame.enabled || frame.userRotating || this.sinceUserS < CAMERA_FOLLOW_GRACE_S) {
      return null;
    }
    const follow = frame.follow;
    if (!follow?.forward || !Number.isFinite(follow.heading)) return null;
    const target = behindYaw(follow.heading);
    return Math.abs(wrapAngle(target - frame.currentYaw)) < CAMERA_FOLLOW_DEAD_ZONE ? null : target;
  }

  /** Forget the grace timer (leaving the world). */
  reset(): void {
    this.sinceUserS = Number.POSITIVE_INFINITY;
  }
}
