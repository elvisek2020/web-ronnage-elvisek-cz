/**
 * Camera settings applied to raw input (M4.4 §4.4). Kept outside `render/camera-rig.ts` on
 * purpose (M4.2 reworks the rig): `main.ts` scales the input before it reaches the rig.
 */
import type { CameraSettings } from './settings-schema';

/** The fields the input scaling reads (M4.6 added `autoFollow`, which it ignores). */
type CameraInputSettings = Pick<CameraSettings, 'sensitivity' | 'invert'>;

function sign(camera: CameraInputSettings): number {
  return camera.invert ? -1 : 1;
}

/** Right-drag pixels → pixels for `rig.rotateByPixels` (sensitivity × invert). */
export function scaleDragPixels(dx: number, camera: CameraInputSettings): number {
  const scaled = dx * camera.sensitivity * sign(camera);
  return scaled === 0 ? 0 : scaled; // no -0
}

/** Q/E direction (+1, -1, 0) → direction for the rig (invert only; speed stays the rig's). */
export function scaleYawDirection(direction: number, camera: CameraInputSettings): number {
  const scaled = direction * sign(camera);
  return scaled === 0 ? 0 : scaled;
}

/** Vertical right-drag pixels → pixels for `rig.tiltByPixels` (sensitivity only; invert is for turning). */
export function scaleTiltPixels(dy: number, camera: CameraInputSettings): number {
  const scaled = dy * camera.sensitivity;
  return scaled === 0 ? 0 : scaled;
}
