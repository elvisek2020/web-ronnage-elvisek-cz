import type { Zone } from '@ronnage/content-schema';
import type { Position } from './components';

/** True when (x, z) is finite and inside the zone rectangle 0..width x 0..depth (edges included). */
export function isInsideZone(zone: Zone, x: number, z: number): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
  const { width, depth } = zone.size;
  return x >= 0 && x <= width && z >= 0 && z <= depth;
}

/** The zone's spawn point as a Position facing heading 0. */
export function zoneSpawnPosition(zone: Zone): Position {
  return { x: zone.spawn_point.x, z: zone.spawn_point.z, heading: 0 };
}
