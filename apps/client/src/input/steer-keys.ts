/**
 * M4.6 (docs/milestones/M4.6.md §7.2, ADR 0022 §7): pure geometry of WASD steering relative to the
 * camera. Conventions:
 *
 * - `MoveAxes`: `forward` +1 = W, -1 = S; `right` +1 = D, -1 = A (opposite keys cancel);
 * - local angle (radians): `atan2(right, forward)`, 0 = straight ahead, π/2 = right, ±π = back;
 * - camera yaw = `CameraRig.currentYaw` (camera at `target + (sin yaw, cos yaw) · d`), so the
 *   camera looks along heading `yaw + π`;
 * - world heading as `PlayerState.heading` / three.js: 0 faces +Z, π/2 faces +X (dx = sin, dz = cos).
 *
 * Hence W = yaw + π, D = yaw + π/2, A = yaw − π/2, S = yaw: `steerHeading = yaw + π − local`.
 */
import type { KeyActionId } from './keymap';

/** Direction of the held movement keys (-1, 0 or 1 each) or of the stick of a finger. */
export interface MoveAxes {
  forward: number;
  right: number;
  /** Only the stick (`touch-stick.ts`): how far it is pushed says whether to run, not the setting. */
  run?: boolean;
}

/** No movement key held. */
export const NO_MOVE_AXES: Readonly<MoveAxes> = Object.freeze({ forward: 0, right: 0 });

const axis = (plus: boolean, minus: boolean): -1 | 0 | 1 => (plus === minus ? 0 : plus ? 1 : -1);

/** Axes from the `move_*` hold actions (opposite keys cancel each other). */
export function moveAxesOf(holding: (action: KeyActionId) => boolean): MoveAxes {
  return {
    forward: axis(holding('move_forward'), holding('move_back')),
    right: axis(holding('move_right'), holding('move_left')),
  };
}

/** True when some movement direction is held (after cancelling opposite keys). */
export function hasMove(axes: MoveAxes): boolean {
  return axes.forward !== 0 || axes.right !== 0;
}

/** The held keys have a forward component (W, W+A, W+D): the camera may follow (§7.6). */
export function hasForward(axes: MoveAxes): boolean {
  return axes.forward > 0;
}

/** Stable identity of the held direction set (`"1,-1"`), for "the held set changed" checks. */
export function axesKey(axes: MoveAxes): string {
  return `${axes.forward},${axes.right}`;
}

/** Local steering angle of the keys (radians, 0 = forward, π/2 = right), null when none is held. */
export function localSteerAngle(axes: MoveAxes): number | null {
  if (!hasMove(axes)) return null;
  return Math.atan2(axes.right, axes.forward);
}

/** World heading (radians, unwrapped) of a local steering angle seen from a camera yaw. */
export function steerHeading(cameraYaw: number, local: number): number {
  return cameraYaw + Math.PI - local;
}
