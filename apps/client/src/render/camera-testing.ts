/**
 * For the tests of the camera (docs/modules/client-camera.md): somebody runs over the real map and the camera is asked in every
 * frame, exactly as `WorldView.frame` asks it.
 */
import { readFileSync } from 'node:fs';
import { createFloorField, type ZoneScene } from '@ronnage/content-schema';
import { collisionGridFromRuns, type CollisionGrid } from '@ronnage/shared';
import { MathUtils, PerspectiveCamera, Vector3 } from 'three';
import { CameraRig, TARGET_FOLLOW_RATE } from './camera-rig';
import { createTerrainHeights } from './world/terrain-heights';
import { heightAt as terrainHeightAt } from './terrain';

export const BUNDLE = new URL('../../../../content/dist/content.bundle.json', import.meta.url);

export interface Ground {
  readonly grid: CollisionGrid;
  /** What the feet stand on (with the floors of the map) and the land under it. */
  readonly heightAt: (x: number, z: number) => number;
  readonly landAt: (x: number, z: number) => number;
}

export function realGround(): Ground {
  const bundle = JSON.parse(readFileSync(BUNDLE, 'utf8')) as {
    maps: Record<
      string,
      ZoneScene & {
        nav: { cols: number; rows: number; cell_size_m: number; blocked_runs: number[] };
      }
    >;
  };
  const { nav, ...scene } = bundle.maps['map.greenhollow']!;
  const grid = collisionGridFromRuns(nav.cols, nav.rows, nav.cell_size_m, nav.blocked_runs);
  const heights = createTerrainHeights(scene, undefined, { collision: grid });
  const floors = createFloorField(scene.floors);
  const landAt = (x: number, z: number) => terrainHeightAt(heights, x, z);
  return { grid, landAt, heightAt: (x, z) => floors.at(x, z) ?? landAt(x, z) };
}

export type Point = readonly [x: number, z: number];

export interface View {
  readonly distance: number;
  /** Degrees above the ground and to the side of the way (0 = from behind). */
  readonly tilt: number;
  readonly side: number;
}

export interface Frame {
  readonly x: number;
  readonly z: number;
  /** Land between the camera and the chest of the character. */
  readonly hidden: boolean;
  /** How far the camera is above the land (m) and how far everything its picture begins with (`pictureClear`). */
  readonly clear: number;
  readonly pictureClear: number;
  /** The feet, the camera and how high on the picture the feet are (share of its height, 0 = the middle). */
  readonly feet: number;
  readonly camera: Vector3;
  readonly picture: number;
}

export const FPS = 60;
export const RUN_MPS = 9;
const CHEST_M = 1.2;

/** Runs along `way` and gives every frame. The camera keeps its direction, as it does for a click on the ground. */
export function ride(
  ground: Ground,
  way: readonly Point[],
  view: View,
  speed = RUN_MPS,
  rig = new CameraRig(),
): Frame[] {
  rig.setGround(ground.landAt);
  rig.setFooting(ground.heightAt);
  const [from, to] = [way[0]!, way.at(-1)!];
  const heading = MathUtils.radToDeg(Math.atan2(to[0] - from[0], to[1] - from[1]));
  rig.setView(heading + view.side, view.tilt, view.distance);
  rig.target.set(from[0], ground.heightAt(from[0], from[1]), from[1]);
  const dt = 1 / FPS;
  const focus = new Vector3();
  const frames: Frame[] = [];
  const eye = new Vector3();
  const look = new Vector3();
  const step = (x: number, z: number) => {
    focus.set(x, ground.heightAt(x, z), z);
    rig.followTarget(focus, dt, TARGET_FOLLOW_RATE);
    rig.advance(dt);
    rig.position(eye);
    rig.lookedAt(look);
    // The feet on the picture: the angle between the way to them and the middle of the view, up and down.
    const flat = Math.hypot(look.x - eye.x, look.z - eye.z);
    const [ux, uz] = [(look.x - eye.x) / flat, (look.z - eye.z) / flat];
    const ahead = (focus.x - eye.x) * ux + (focus.z - eye.z) * uz;
    const angle = Math.atan2(focus.y - eye.y, ahead) - Math.atan2(look.y - eye.y, flat);
    let hidden = false;
    for (let f = 0.04; f < 1 && !hidden; f += 0.04)
      hidden =
        ground.landAt(x + (eye.x - x) * f, z + (eye.z - z) * f) >
        focus.y + CHEST_M + (eye.y - focus.y - CHEST_M) * f;
    frames.push({
      x,
      z,
      hidden,
      clear: eye.y - ground.landAt(eye.x, eye.z),
      pictureClear: pictureClear(rig, ground.landAt),
      feet: focus.y,
      camera: eye.clone(),
      picture: angle / MathUtils.degToRad(45),
    });
  };
  for (let i = 0; i < FPS / 2; i++) step(from[0], from[1]);
  frames.length = 0;
  for (let i = 1; i < way.length; i++) {
    const [a, b] = [way[i - 1]!, way[i]!];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.round((length / speed) * FPS));
    for (let s = 1; s <= steps; s++)
      step(a[0] + ((b[0] - a[0]) * s) / steps, a[1] + ((b[1] - a[1]) * s) / steps);
  }
  return frames;
}

/** The camera of the game (`renderer.ts`): its picture begins half a metre in front of it. */
const PICTURE = new PerspectiveCamera(45, 16 / 9, 0.5, 100);
/** How far the edge where the picture begins is above the land (m): below 0 the player looks through the hill. */
export function pictureClear(rig: CameraRig, landAt: Ground['landAt']): number {
  rig.apply(PICTURE);
  PICTURE.updateMatrixWorld(true);
  const point = new Vector3();
  let lowest = Number.POSITIVE_INFINITY;
  for (let i = -1; i <= 1; i += 0.5)
    for (let j = -1; j <= 1; j += 0.5) {
      point.set(i, j, -1).unproject(PICTURE);
      lowest = Math.min(lowest, point.y - landAt(point.x, point.z));
    }
  return lowest;
}

/** A curved run that keeps to open cells and so follows the foot of every rock it meets, one point per frame. */
export function wander({ grid }: Ground, from: Point, seed: number, seconds: number): Point[] {
  const open = (x: number, z: number) =>
    grid.blocked[Math.floor(z / grid.cellSize) * grid.cols + Math.floor(x / grid.cellSize)] === 0;
  let [x, z] = from;
  let heading = seed;
  const way: Point[] = [from];
  for (let i = 0; i < seconds * FPS; i++) {
    const bend = 0.8 * Math.sin(seed * 7 + Math.floor(i / FPS) * 2.4);
    heading += bend / FPS;
    for (let tries = 0; tries < 24; tries++) {
      const nx = x + (Math.sin(heading) * RUN_MPS) / FPS;
      const nz = z + (Math.cos(heading) * RUN_MPS) / FPS;
      if (open(nx, nz)) {
        [x, z] = [nx, nz];
        break;
      }
      heading += bend > 0 ? 0.26 : -0.26;
    }
    way.push([x, z]);
  }
  return way;
}

export interface Shake {
  /** What is left of the height after everything slower than about half a second (cm, root mean square). */
  readonly bobCm: number;
  /** The same of the feet on the picture (thousandths of the height of the picture). */
  readonly pictureBob: number;
  /** The largest change of the speed up or down between two frames (m/s) and the 99th percentile. */
  readonly jerk: number;
  readonly jerk99: number;
  /** How many times in ten seconds it turns between up and down (faster than 10 cm/s both ways). */
  readonly turns: number;
  /** The farthest the feet get from their place on the picture (share of its height). */
  readonly away: number;
}

const SIGMA = 0.25 * FPS;
const KERNEL = Array.from({ length: 2 * 45 + 1 }, (_, i) =>
  Math.exp(-(((i - 45) / SIGMA) ** 2) / 2),
);
/** What is left of a line after its slow part. */
function quick(line: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 45; i < line.length - 45; i++) {
    let [sum, weight] = [0, 0];
    for (let k = 0; k < KERNEL.length; k++) {
      sum += KERNEL[k]! * line[i + k - 45]!;
      weight += KERNEL[k]!;
    }
    out.push(line[i]! - sum / weight);
  }
  return out;
}
const rms = (line: readonly number[]) =>
  Math.sqrt(line.reduce((a, b) => a + b * b, 0) / line.length);

export function shakeOf(frames: readonly Frame[]): Shake {
  const y = frames.map((f) => f.camera.y);
  const speed = y.slice(1).map((v, i) => (v - y[i]!) * FPS);
  const change = speed.slice(1).map((v, i) => Math.abs(v - speed[i]!));
  let [turns, sign] = [0, 0];
  for (const v of speed) {
    if (Math.abs(v) < 0.1) continue;
    if (sign !== 0 && Math.sign(v) !== sign) turns++;
    sign = Math.sign(v);
  }
  const middle = frames.map((f) => f.picture);
  return {
    bobCm: rms(quick(y)) * 100,
    pictureBob: rms(quick(middle)) * 1000,
    jerk: Math.max(...change),
    jerk99: [...change].sort((a, b) => a - b)[Math.floor(change.length * 0.99)]!,
    turns: (turns / frames.length) * FPS * 10,
    away: Math.max(...middle.map(Math.abs)),
  };
}
