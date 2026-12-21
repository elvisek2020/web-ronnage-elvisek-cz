import type { EntityId, World } from '../../core';
import { Player } from './components';

/** The entity of a present character, or undefined. Read-only helper for adapters and modules. */
export function findPlayerEntity(world: World, characterId: string): EntityId | undefined {
  // Linear scan is fine for M1 zone sizes (tens of players); an index can come with AOI in M2.
  return world
    .query(Player)
    .find((entity) => world.require(entity, Player).characterId === characterId);
}
