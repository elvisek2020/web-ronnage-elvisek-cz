import type { ContentBundle } from '@ronnage/content-schema';
import type { EntityId, SimContext, World } from '../../core';
import { InZone } from '../spatial';
import { Discoveries, Finds } from './components';
import type { DiscoveryState } from './types';
import { insertSorted, zoneOfEntity } from './zone';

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

/**
 * Somebody showed the character the waystone `id` of its zone (`quest.teaches`): remembered and told like one it found itself
 * (`discovery.found`, xp 0), so the server stores it. False = unknown stone, or known already.
 */
export function learnWaystone(
  { bus, content, world }: Pick<SimContext, 'bus' | 'content' | 'world'>,
  entity: EntityId,
  id: string,
): boolean {
  const zone = zoneOfEntity(world, content, entity);
  if (!zone?.waystones?.some((stone) => stone.id === id)) return false;
  if (hasDiscoveredWaystone(world, content, entity, id)) return false;
  const known = world.get(entity, Discoveries) ?? { waystones: [], landmarks: [] };
  world.add(entity, Discoveries, { ...known, waystones: insertSorted(known.waystones, id) });
  bus.emit('discovery.found', { entity, kind: 'waystone', id, xp: 0 });
  return true;
}

const NO_FINDS: Readonly<Finds> = { ids: [], lastDay: '' };

/** P1: the finds of a character and the day of the last one. Pure read. */
export function findsOf(world: World, entity: EntityId): Readonly<Finds> {
  return (world.exists(entity) && world.get(entity, Finds)) || NO_FINDS;
}

/**
 * P1: the character has found `id` on `day`: remembered and `discovery.found {kind: 'find', xp: 0}` emitted, which the server stores. False = it
 * has it already. Which one is next, that there is one a day and where it lies is the business of whoever calls this.
 */
export function addFind(
  { bus, world }: Pick<SimContext, 'bus' | 'world'>,
  entity: EntityId,
  id: string,
  day: string,
): boolean {
  const { ids, lastDay } = findsOf(world, entity);
  if (ids.includes(id)) return false;
  world.add(entity, Finds, { ids: insertSorted(ids, id), lastDay: day > lastDay ? day : lastDay });
  bus.emit('discovery.found', { entity, kind: 'find', id, xp: 0, day });
  return true;
}
