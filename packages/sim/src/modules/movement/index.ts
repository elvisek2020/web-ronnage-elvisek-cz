/**
 * `movement`: click-to-move for any entity with Position + InZone (docs/modules/movement.md).
 * `move_to` validates the target, plans an A* path on the zone's navigation grid and smooths it;
 * the `movement.advance` system walks the entity along it.
 */
import { BalanceSchema, ZoneSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import './events';
import { moveToCommand, stopCommand } from './commands';
import { Immobile, MovePath, MoveSpeed, SearchCredit } from './components';
import { advanceSystem } from './systems';

export { Immobile, MovePath, MoveSpeed, type Waypoint } from './components';
export { planMove, setImmobile, stopMoving } from './api';
export { isMoving } from './queries';
export {
  findPath,
  hasLineOfSight,
  pathCostBound,
  smoothPath,
  STEP_COST,
  truncatePath,
  type PathSearchFailure,
  type PathSearchLimits,
  type PathSearchResult,
} from './pathfinding';
export {
  MOVEMENT_COMMANDS,
  MOVEMENT_ERRORS,
  type MovementError,
  type MoveToPayload,
  type PlanMoveOptions,
  type StopPayload,
  type StopReason,
} from './types';

export { PATH_SEARCH_SECTION } from './constants';

export const movementModule: GameModule = {
  id: 'movement',
  dependsOn: ['spatial'],
  contentSchemas: {
    zones: z.record(z.string(), ZoneSchema),
    balance: z.looseObject({ movement: BalanceSchema.shape.movement }),
  },
  components: [MovePath, SearchCredit, MoveSpeed, Immobile],
  commands: [moveToCommand, stopCommand],
  systems: [advanceSystem],
};
