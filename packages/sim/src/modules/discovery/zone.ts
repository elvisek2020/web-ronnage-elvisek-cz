import type { ContentBundle, Zone } from '@ronnage/content-schema';
import type { EntityId, World } from '../../core';
import { InZone } from '../spatial';

/** @internal The zone of an entity with InZone, when the content knows it. */
export function zoneOfEntity(
  world: World,
  content: ContentBundle,
  entity: EntityId,
): Zone | undefined {
  const zoneId = world.get(entity, InZone)?.zoneId;
  return zoneId !== undefined && Object.hasOwn(content.zones, zoneId)
    ? content.zones[zoneId]
    : undefined;
}

/** @internal Area ids of the zone that can be discovered (`discover` or `vista`), content order. */
export function discoverableAreaIds(zone: Zone): string[] {
  return zone.areas
    .filter((a) => a.discover !== undefined || a.vista !== undefined)
    .map((a) => a.id);
}

/** @internal Inserts `id` into the sorted, duplicate-free `list` (returns a new array). */
export function insertSorted(list: readonly string[], id: string): string[] {
  if (list.includes(id)) return [...list];
  return [...list, id].sort();
}
