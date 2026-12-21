/**
 * Town bounds for the music director (M4.4 §6.4, pure): the axis-aligned bounding box of the
 * rotated footprints of the zone's `wall` and `gate` props, or a circle around the zone spawn when
 * the map has none (or no map is loaded yet). No map schema change: M4.2 owns the map.
 */
import type { AudioRules, MapProp, ZoneScene } from '@ronnage/content-schema';
import type { AudioZone, Point2 } from './types';

export type TownBounds =
  | { kind: 'box'; minX: number; maxX: number; minZ: number; maxZ: number }
  | { kind: 'circle'; x: number; z: number; radius: number };

/** Prop models that outline the town. */
const TOWN_PROP_MODELS: ReadonlySet<MapProp['model']> = new Set(['wall', 'gate']);

/**
 * Half extents on x and z of a prop's rotated footprint: width runs along local x, depth along
 * local z, both turned by `rot` (yaw) and multiplied by `scale`. A prop without a footprint is a
 * point. Rotated wall segments thus stay on the wall line instead of inflating the box (M4.2's
 * beginner route runs right along the east wall).
 */
function halfExtents(prop: MapProp): { x: number; z: number } {
  const halfWidth = ((prop.width ?? 0) / 2) * prop.scale;
  const halfDepth = ((prop.depth ?? 0) / 2) * prop.scale;
  const cos = Math.abs(Math.cos(prop.rot));
  const sin = Math.abs(Math.sin(prop.rot));
  return { x: halfWidth * cos + halfDepth * sin, z: halfWidth * sin + halfDepth * cos };
}

export function townBounds(
  zone: AudioZone,
  scene: ZoneScene | null,
  rules: Pick<AudioRules, 'town_fallback_radius_m'>,
): TownBounds {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const prop of scene?.props ?? []) {
    if (!TOWN_PROP_MODELS.has(prop.model)) continue;
    const half = halfExtents(prop);
    minX = Math.min(minX, prop.x - half.x);
    maxX = Math.max(maxX, prop.x + half.x);
    minZ = Math.min(minZ, prop.z - half.z);
    maxZ = Math.max(maxZ, prop.z + half.z);
  }
  if (minX <= maxX) return { kind: 'box', minX, maxX, minZ, maxZ };
  return { kind: 'circle', x: zone.spawnX, z: zone.spawnZ, radius: rules.town_fallback_radius_m };
}

/**
 * Whether `point` is inside the bounds grown by `padding` metres: strictly inside with padding 0
 * (entering the town), up to and including the padded edge otherwise (staying in the town).
 */
export function isInsideTown(bounds: TownBounds, point: Point2, padding: number): boolean {
  if (bounds.kind === 'circle') {
    const distance = Math.hypot(point.x - bounds.x, point.z - bounds.z);
    return padding > 0 ? distance <= bounds.radius + padding : distance < bounds.radius;
  }
  if (padding > 0) {
    return (
      point.x >= bounds.minX - padding &&
      point.x <= bounds.maxX + padding &&
      point.z >= bounds.minZ - padding &&
      point.z <= bounds.maxZ + padding
    );
  }
  return (
    point.x > bounds.minX && point.x < bounds.maxX && point.z > bounds.minZ && point.z < bounds.maxZ
  );
}
