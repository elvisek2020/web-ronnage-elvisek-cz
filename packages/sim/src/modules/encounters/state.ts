import type { Encounter } from '@ronnage/content-schema';
import type { EntityId, SimContext, World } from '../../core';
import { EncounterRun } from './components';
import type { SimEncounterNews } from './types';

/** @internal The encounter with this id, undefined for one the content does not know. */
export function encounterOf(
  { content }: Pick<SimContext, 'content'>,
  id: string,
): Encounter | undefined {
  const { encounters = {} } = content;
  return Object.hasOwn(encounters, id) ? encounters[id] : undefined;
}

/** @internal Creatures whose fight goes on, ascending. */
export const runningMobs = (world: World): EntityId[] =>
  world.query(EncounterRun).filter((mob) => world.require(mob, EncounterRun).result === null);

/** @internal The creature a character fights now, null = none. */
export const mobOf = (world: World, fighter: EntityId): EntityId | null =>
  runningMobs(world).find((mob) => world.require(mob, EncounterRun).fighter === fighter) ?? null;

/** @internal Replaces fields of a run. */
export function writeRun(world: World, mob: EntityId, changes: Partial<EncounterRun>): void {
  world.add(mob, EncounterRun, { ...world.require(mob, EncounterRun), ...changes });
}

/** @internal HN, PV1: the owner hears of it (`encounters.told`), with everything the fight has now. */
export function tell({ world, bus }: SimContext, mob: EntityId, news: SimEncounterNews): void {
  const { fighter, encounterId } = world.require(mob, EncounterRun);
  bus.emit('encounters.told', { entity: fighter, mob, encounterId, news });
}
