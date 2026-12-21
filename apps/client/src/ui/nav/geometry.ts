/**
 * Pure geometry of the orientation HUD (docs/milestones/M4.5.md §7.2–7.3).
 *
 * World: x grows east, z grows south (metres). Bearings are clockwise from north in radians:
 * 0 = north = −z, π/2 = east = +x (the camera bearing from `NavSource.cameraBearing()`).
 * Headings of characters use the render convention: facing direction (sin h, cos h) in x/z.
 *
 * Map projection with rotation `b` (camera bearing in rotating mode, 0 for north-up): a world
 * offset (dx, dz) from the map centre lands at the screen offset
 * `sx = dx·cos b + dz·sin b`, `sy = −dx·sin b + dz·cos b` (screen y grows down), so the camera's
 * forward direction points up. `screenToWorld` is the exact inverse.
 */

export const TAU = Math.PI * 2;

/** Wraps an angle into [0, 2π). */
export function wrapTau(radians: number): number {
  const wrapped = radians - TAU * Math.floor(radians / TAU);
  return wrapped >= TAU ? 0 : wrapped;
}

/** Wraps an angle into [−π, π). */
export function wrapPi(radians: number): number {
  return wrapTau(radians + Math.PI) - Math.PI;
}

/** Bearing from one point to another (clockwise from north, [0, 2π)); 0 when they coincide. */
export function bearingTo(fromX: number, fromZ: number, toX: number, toZ: number): number {
  const dx = toX - fromX;
  const dz = toZ - fromZ;
  if (dx === 0 && dz === 0) return 0;
  return wrapTau(Math.atan2(dx, -dz));
}

export function distance(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(bx - ax, bz - az);
}

export interface ScreenOffset {
  sx: number;
  sy: number;
}

export interface WorldOffset {
  dx: number;
  dz: number;
}

/** World offset → screen offset (same unit) for a map turned by `bearing`. */
export function worldToScreen(dx: number, dz: number, bearing: number): ScreenOffset {
  const cos = Math.cos(bearing);
  const sin = Math.sin(bearing);
  return { sx: dx * cos + dz * sin, sy: -dx * sin + dz * cos };
}

/** Inverse of `worldToScreen`. */
export function screenToWorld(sx: number, sy: number, bearing: number): WorldOffset {
  const cos = Math.cos(bearing);
  const sin = Math.sin(bearing);
  return { dx: sx * cos - sy * sin, dz: sx * sin + sy * cos };
}

/**
 * Screen angle (clockwise from "up") of a character facing `heading` on a map turned by
 * `bearing`: the self arrow of the minimap and the zone map.
 */
export function headingOnScreen(heading: number, bearing: number): number {
  const { sx, sy } = worldToScreen(Math.sin(heading), Math.cos(heading), bearing);
  return Math.atan2(sx, -sy);
}

/** A round map view: centre in the world, rotation, visible radius in metres and pixels. */
export interface CircleView {
  centerX: number;
  centerZ: number;
  bearing: number;
  radiusM: number;
  radiusPx: number;
}

/** World point → pixel offset from the circle centre (not clamped). */
export function projectToCircle(view: CircleView, x: number, z: number): ScreenOffset {
  const k = view.radiusPx / view.radiusM;
  const { sx, sy } = worldToScreen(x - view.centerX, z - view.centerZ, view.bearing);
  return { sx: sx * k, sy: sy * k };
}

/**
 * Pixel offset from the circle centre → world point, null when the point is outside the circle
 * (a minimap click there is ignored).
 */
export function circleToWorld(
  view: CircleView,
  px: number,
  py: number,
): { x: number; z: number } | null {
  if (!(view.radiusPx > 0) || !(view.radiusM > 0)) return null;
  if (px * px + py * py > view.radiusPx * view.radiusPx) return null;
  const k = view.radiusM / view.radiusPx;
  const { dx, dz } = screenToWorld(px * k, py * k, view.bearing);
  return { x: view.centerX + dx, z: view.centerZ + dz };
}

/** Pulls an offset back onto a circle of `radius` when it lies outside. */
export function clampToRadius(
  sx: number,
  sy: number,
  radius: number,
): ScreenOffset & { clamped: boolean } {
  const length = Math.hypot(sx, sy);
  if (length <= radius || length === 0) return { sx, sy, clamped: false };
  const k = radius / length;
  return { sx: sx * k, sy: sy * k, clamped: true };
}

/** Keeps a point inside the zone rectangle [0, width) × [0, depth) (a hair inside the far edge). */
export function clampToZone(
  x: number,
  z: number,
  width: number,
  depth: number,
): { x: number; z: number } {
  const inset = 0.01;
  return {
    x: Math.min(Math.max(x, 0), Math.max(0, width - inset)),
    z: Math.min(Math.max(z, 0), Math.max(0, depth - inset)),
  };
}
