/**
 * `movement`: click-to-move for any entity with Position + InZone (docs/modules/movement.md).
 * `move_to` validates the target, plans an A* path on the zone's navigation grid and smooths it;
 * the `movement.advance` system walks the entity along it. M4.6 (ADR 0022): keyboard steering
 * (`movement.steer` command + system) moves the entity step by step with grid collision, no A*.
 */
import { BalanceSchema, ZoneSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import './events';
import { moveToCommand, steerCommand, steerResetCommand, stopCommand } from './commands';
import {
  Immobile,
  MovePath,
  MoveSpeed,
  SearchCredit,
  SpeedFactor,
  SpeedSources,
  Steer,
} from './components';
import { advanceSystem, steerSystem } from './systems';

export {
  Immobile,
  MovePath,
  MoveSpeed,
  SpeedFactor,
  SpeedSources,
  Steer,
  type Waypoint,
} from './components';
export {
  planMove,
  resetSteering,
  setImmobile,
  setSpeedFactor,
  SPEED_FACTOR_RANGE,
  stopMoving,
  stopSteering,
} from './api';
export { isMoving, speedFactorOf, steerStateOf, steerVelocityOf } from './queries';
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
  type SteerEndReason,
  type SteerPayload,
  type SteerState,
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
  components: [MovePath, SearchCredit, MoveSpeed, Immobile, SpeedFactor, SpeedSources, Steer],
  commands: [moveToCommand, stopCommand, steerCommand, steerResetCommand],
  systems: [advanceSystem, steerSystem],
};
