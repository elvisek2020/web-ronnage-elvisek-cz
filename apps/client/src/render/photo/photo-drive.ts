/**
 * The camera of the photo mode in the hand of a tool (`tools/trailer`): it says where the camera is for the next
 * picture and hears whether the world around it is complete. Only the photo mode publishes it, the game never does.
 */
import type { CameraRig } from '../camera-rig';

/** One place of the camera. `y` is a height above the sea, not above the ground: the camera must not follow every bump. */
export interface PhotoPose {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Degrees, 90 = east, like `look` in the address. */
  readonly look: number;
  /** Degrees below the horizon. */
  readonly tilt: number;
  readonly dist: number;
  readonly fov: number;
  /** The hour, 0 to 1; null = the one of the address. */
  readonly time: number | null;
  /** How high the sea stands over the shoals, 0 = low water, 1 = high water; null = as in the address. */
  readonly tide: number | null;
  /** Around which place the land is drawn finely; null = around the point the camera looks at. */
  readonly focus: { readonly x: number; readonly z: number } | null;
}

export interface PhotoDrive {
  /** The camera of all pictures from now on. Throws at a number that is none. */
  pose(pose: PhotoPose): void;
  /** Height of the land (m), to lay a path over it. */
  landAt(x: number, z: number): number;
  /** The beacon of the watch burns turquoise, as for whoever lit it, or ember. */
  beacon(lit: boolean): void;
  /** Only these waystones are awake (ids of the world guide). */
  awake(ids: readonly string[]): void;
  /** This waystone wakes up now, as for whoever just found it. */
  awaken(id: string): void;
  /** How much of the world around the camera is still to be loaded or built. */
  pending(): number;
}

declare global {
  var __ronnagePhotoDrive: PhotoDrive | undefined;
}

type Numbers = 'x' | 'y' | 'z' | 'look' | 'tilt' | 'dist' | 'fov';
const NUMBERS: readonly Numbers[] = ['x', 'y', 'z', 'look', 'tilt', 'dist', 'fov'];

/** Refuses a pose with a hole in it: a camera at NaN draws a black picture and nobody knows why. */
export function checkedPose(pose: PhotoPose): PhotoPose {
  for (const name of NUMBERS) {
    if (!Number.isFinite(pose[name])) throw new Error(`photo pose: ${name} is ${pose[name]}`);
  }
  return pose;
}

/** Puts the rig exactly there, without easing. */
export function applyPose(
  rig: Pick<CameraRig, 'target' | 'setView'>,
  { x, y, z, look, tilt, dist }: PhotoPose,
): void {
  rig.target.set(x, y, z);
  rig.setView(look, tilt, dist);
}
