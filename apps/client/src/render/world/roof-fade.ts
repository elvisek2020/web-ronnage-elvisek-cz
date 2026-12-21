/**
 * Roof fade (M4.3.1, docs/milestones/M4.3.1.md §5.4): a house roof that hides the own character
 * fades to `ROOF_FADE_OPACITY` over `ROOF_FADE_S` and back. Pure maths (which roofs, how far
 * along the fade); the prop layer applies the opacity to the per-house roof materials. Nothing
 * here allocates per call, so it can run every frame.
 */
import type { MapProp } from '@ronnage/content-schema';
import type { Vector3 } from 'three';
import { houseShape } from './prop-placement';

/** Opacity of a faded roof. */
export const ROOF_FADE_OPACITY = 0.2;
/** Duration of a full fade (s). */
export const ROOF_FADE_S = 0.25;
/** Radius of the capsule around the camera → character segment (m). */
export const ROOF_FADE_RADIUS_M = 0.5;
/** The segment ends this far above the character's feet (its chest). */
export const ROOF_FADE_FOCUS_LIFT_M = 1.0;
/** Share of the wall height from which the house counts as hiding (upper walls + roof). */
const UPPER_WALL_SHARE = 0.5;

/** The volume of a house that fades (oriented box: roof + upper walls). */
export interface RoofBox {
  readonly x: number;
  readonly z: number;
  /** cos/sin of the house yaw (`MapProp.rot`). */
  readonly cos: number;
  readonly sin: number;
  /** Half extents along the house's local x and z (with the roof overhang). */
  readonly halfX: number;
  readonly halfZ: number;
  readonly yMin: number;
  readonly yMax: number;
}

/** Roof box of a house prop standing at `groundY`. */
export function roofBoxOf(prop: MapProp, groundY: number): RoofBox {
  const shape = houseShape(prop);
  const overhang = (shape.span - Math.min(shape.width, shape.depth)) / 2;
  return {
    x: prop.x,
    z: prop.z,
    cos: Math.cos(prop.rot),
    sin: Math.sin(prop.rot),
    halfX: shape.width / 2 + overhang,
    halfZ: shape.depth / 2 + overhang,
    yMin: groundY + shape.walls * UPPER_WALL_SHARE,
    yMax: groundY + shape.walls + shape.roofHeight,
  };
}

/** World (x, z) → house-local x, z (inverse yaw; three's rotation about +Y). */
function localX(box: RoofBox, x: number, z: number): number {
  const dx = x - box.x;
  const dz = z - box.z;
  return dx * box.cos - dz * box.sin;
}

function localZ(box: RoofBox, x: number, z: number): number {
  const dx = x - box.x;
  const dz = z - box.z;
  return dx * box.sin + dz * box.cos;
}

/** Slab test of the segment p0 + t·d (t ∈ [0, 1]) against [min, max] on one axis. */
function clip(p0: number, d: number, min: number, max: number, range: Float64Array): boolean {
  if (Math.abs(d) < 1e-9) return p0 >= min && p0 <= max;
  let t0 = (min - p0) / d;
  let t1 = (max - p0) / d;
  if (t0 > t1) {
    const swap = t0;
    t0 = t1;
    t1 = swap;
  }
  range[0] = Math.max(range[0] as number, t0);
  range[1] = Math.min(range[1] as number, t1);
  return range[0] <= range[1];
}

const range = new Float64Array(2);

/** True when the segment from `camera` to `target` (world) passes through `box` grown by `radius`. */
export function segmentHitsRoof(
  box: RoofBox,
  camera: Vector3,
  targetX: number,
  targetY: number,
  targetZ: number,
  radius = ROOF_FADE_RADIUS_M,
): boolean {
  const ax = localX(box, camera.x, camera.z);
  const az = localZ(box, camera.x, camera.z);
  const bx = localX(box, targetX, targetZ);
  const bz = localZ(box, targetX, targetZ);
  range[0] = 0;
  range[1] = 1;
  return (
    clip(ax, bx - ax, -box.halfX - radius, box.halfX + radius, range) &&
    clip(az, bz - az, -box.halfZ - radius, box.halfZ + radius, range) &&
    clip(camera.y, targetY - camera.y, box.yMin - radius, box.yMax + radius, range)
  );
}

/**
 * Which roofs should be faded: the focus (own character's feet) stands inside the footprint, or
 * the segment camera → focus + `ROOF_FADE_FOCUS_LIFT_M` passes through the roof volume (+ radius).
 * Writes 1/0 per box into `out` (allocation-free) and returns it.
 */
export function roofsToFade<T extends { [index: number]: number; length: number }>(
  boxes: readonly RoofBox[],
  camera: Vector3,
  focus: Vector3,
  out: T,
): T {
  const ty = focus.y + ROOF_FADE_FOCUS_LIFT_M;
  for (let i = 0; i < boxes.length && i < out.length; i++) {
    const box = boxes[i] as RoofBox;
    const fx = localX(box, focus.x, focus.z);
    const fz = localZ(box, focus.x, focus.z);
    const inside = Math.abs(fx) <= box.halfX && Math.abs(fz) <= box.halfZ;
    out[i] = inside || segmentHitsRoof(box, camera, focus.x, ty, focus.z) ? 1 : 0;
  }
  return out;
}

/** Moves `current` towards `target` at the fade speed (full range in `ROOF_FADE_S`). */
export function stepOpacity(current: number, target: number, dtS: number): number {
  const step = ((1 - ROOF_FADE_OPACITY) / ROOF_FADE_S) * Math.max(dtS, 0);
  if (current < target) return Math.min(target, current + step);
  return Math.max(target, current - step);
}
