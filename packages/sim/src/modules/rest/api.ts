import type { EntityId, World } from '../../core';
import { Player } from '../presence';
import { Sitting } from './components';
import type { RestState } from './types';

/** M4.8: true while the entity sits (has `Sitting`). FINAL (designer). */
export function isSitting(world: World, entity: EntityId): boolean {
  return world.exists(entity) && world.has(entity, Sitting);
}

/**
 * M4.8: seated state of a player character, null for unknown entities and non-players (mobs).
 * FINAL (designer).
 */
export function restStateOf(world: World, entity: EntityId): RestState | null {
  if (!world.exists(entity) || !world.has(entity, Player)) return null;
  const sitting = world.get(entity, Sitting);
  return sitting ? { sitting: true, sinceMs: sitting.sinceMs } : { sitting: false, sinceMs: null };
}
