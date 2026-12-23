/**
 * M4.14 (docs/milestones/M4.14.md §4): the solid buildings the low camera must not look at from
 * behind. From a tilt of 10° the camera stands 4–7 m above the ground, lower than a house or a
 * town wall, so `CameraRig.setWalls` asks which of them lie between the character and the camera.
 * Pure maths over the zone's props; nothing here allocates per call.
 */
import type { MapProp, ZoneScene } from '@ronnage/content-schema';
import { propSize } from '../props';
import { GATE_POST_M, gatePieces, houseShape } from './prop-placement';

/** An upright box: centre, turn (`MapProp.rot`), half extents along its local axes, top height. */
export interface CameraWall {
  readonly x: number;
  readonly z: number;
  readonly cos: number;
  readonly sin: number;
  readonly halfX: number;
  readonly halfZ: number;
  /** World height of its highest edge (houses: the ridge, their gables never fade). */
  readonly top: number;
}

/** Height of the merlons a wall model adds above the prop height (m). */
const MERLON_M = 0.7;

/**
 * Models that hide the character completely (trees and rocks are left alone). M6.3: the buildings, walls
 * and gates of a town are not among them. They dissolve between camera and character on every quality
 * (`town/building-fade.ts`); in lanes 5 m wide the camera would stand over the head all the time.
 */
const SOLID_MODELS: ReadonlySet<string> = new Set([
  'house',
  'wall',
  'gate',
  'ruin_tower',
  'fortress_tower',
  'fortress_wall',
  'palisade',
  'ruin_wall',
]);

function wallOf(prop: MapProp, x: number, width: number, depth: number, top: number): CameraWall {
  const cos = Math.cos(prop.rot);
  const sin = Math.sin(prop.rot);
  return {
    x: prop.x + x * cos,
    z: prop.z - x * sin,
    cos,
    sin,
    halfX: width / 2,
    halfZ: depth / 2,
    top,
  };
}

/** Boxes of the zone's solid buildings standing on `heightAt`; a gate counts as its two posts. */
export function cameraWallsOf(
  scene: Pick<ZoneScene, 'props'>,
  heightAt: (x: number, z: number) => number,
): CameraWall[] {
  const walls: CameraWall[] = [];
  for (const prop of scene.props) {
    if (!SOLID_MODELS.has(prop.model)) continue;
    const ground = heightAt(prop.x, prop.z);
    const { width, depth, height } = propSize(prop);
    if (prop.model === 'house') {
      const shape = houseShape(prop);
      walls.push(wallOf(prop, 0, width, depth, ground + shape.walls + shape.roofHeight));
    } else if (prop.model === 'gate') {
      for (const piece of gatePieces(prop)) {
        if (piece.width !== GATE_POST_M) continue; // the lintel: one walks and looks under it
        walls.push(wallOf(prop, piece.x, piece.width, piece.depth, ground + piece.height));
      }
    } else {
      walls.push(wallOf(prop, 0, width, depth, ground + height + MERLON_M));
    }
  }
  return walls;
}

/** Entry share of the ray `p + r·d` into [-half, half]; writes into `range` (near, far). */
function clip(p: number, d: number, half: number, range: Float64Array): boolean {
  if (Math.abs(d) < 1e-9) return Math.abs(p) <= half;
  const a = (-half - p) / d;
  const b = (half - p) / d;
  range[0] = Math.max(range[0] as number, Math.min(a, b));
  range[1] = Math.min(range[1] as number, Math.max(a, b));
  return range[0] <= range[1];
}

const range = new Float64Array(2);

/**
 * Horizontal distance (m) at which the ray from (x, z) in the unit direction (dirX, dirZ) enters
 * `wall`, or null when it misses it within `reach` or starts inside it.
 */
export function wallDistance(
  wall: CameraWall,
  x: number,
  z: number,
  dirX: number,
  dirZ: number,
  reach: number,
): number | null {
  const dx = x - wall.x;
  const dz = z - wall.z;
  range[0] = 0;
  range[1] = reach;
  const hit =
    clip(dx * wall.cos - dz * wall.sin, dirX * wall.cos - dirZ * wall.sin, wall.halfX, range) &&
    clip(dx * wall.sin + dz * wall.cos, dirX * wall.sin + dirZ * wall.cos, wall.halfZ, range);
  const near = range[0];
  return hit && near > 0 ? near : null;
}

/** Calls `visit` with the entry distance and the top of every wall the ray crosses. */
export function visitWalls(
  walls: readonly CameraWall[],
  x: number,
  z: number,
  dirX: number,
  dirZ: number,
  reach: number,
  visit: (distance: number, top: number) => void,
): void {
  for (const wall of walls) {
    const distance = wallDistance(wall, x, z, dirX, dirZ, reach);
    if (distance !== null) visit(distance, wall.top);
  }
}
