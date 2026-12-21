import type { EntityId, World } from '../../core';
import { MovePath } from './components';

/** True while the entity walks along a path (server projects it as `moving`). */
export function isMoving(world: World, entity: EntityId): boolean {
  return world.has(entity, MovePath);
}
