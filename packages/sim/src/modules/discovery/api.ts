import type { ContentBundle } from '@ronnage/content-schema';
import type { EntityId, World } from '../../core';
import { InZone } from '../spatial';
import { Discoveries } from './components';
import type { DiscoveryState } from './types';

/**
 * What the character knows: stored discoveries plus the zone's `known_by_default` stones, ids
 * sorted ascending. Empty lists for an entity without `Discoveries` (then only default stones of
 * its zone). Pure read.
 */
export function discoveriesOf(
  world: World,
  content: ContentBundle,
  entity: EntityId,
): DiscoveryState {
  const stored = world.get(entity, Discoveries);
  const zoneId = world.get(entity, InZone)?.zoneId;
  const zone =
    zoneId !== undefined && Object.hasOwn(content.zones, zoneId)
      ? content.zones[zoneId]
      : undefined;
  const defaults = (zone?.waystones ?? []).filter((s) => s.known_by_default).map((s) => s.id);
  const waystones = [...new Set([...defaults, ...(stored?.waystones ?? [])])].sort();
  const landmarks = [...(stored?.landmarks ?? [])].sort();
  return { waystones, landmarks };
}

/** True when the character knows the waystone `id` (stored or `known_by_default`). */
export function hasDiscoveredWaystone(
  world: World,
  content: ContentBundle,
  entity: EntityId,
  id: string,
): boolean {
  return discoveriesOf(world, content, entity).waystones.includes(id);
}
