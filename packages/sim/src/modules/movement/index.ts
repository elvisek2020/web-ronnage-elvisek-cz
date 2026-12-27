/**
 * `movement`: click-to-move for any entity with Position + InZone (docs/modules/movement.md).
 * `move_to` validates the target, plans an A* path on the zone's navigation grid and smooths it;
 * the `movement.advance` system walks the entity along it. M4.6 (ADR 0022): keyboard steering
 * (`movement.steer` command + system) moves the entity step by step with grid collision, no A*.
 * M4.15 (ADR 0048): far targets are reached over a coarse route; `movement.route` appends the next
 * exact leg while the entity walks.
 */
import { BalanceSchema, ZoneSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import './events';
import { moveToCommand, steerCommand, steerResetCommand, stopCommand } from './commands';
import {
  GroundProof,
  Immobile,
  MoveHold,
  MovePath,
  MoveSpeed,
  Planted,
  SearchCredit,
  SpeedFactor,
  SpeedSources,
  Steer,
} from './components';
import { advanceSystem, routeSystem, steerSystem } from './systems';

export {
  GroundProof,
  Immobile,
  MoveHold,
  MovePath,
  MoveSpeed,
  Planted,
  SpeedFactor,
  SpeedSources,
  Steer,
  type PathRoute,
  type Waypoint,
} from './components';
export {
  drainPathWindowSamples,
  endRoute,
  planMove,
  prepareNavigation,
  resetSteering,
  setImmobile,
  setMoveHold,
  setSpeedFactor,
  stopMoving,
  stopSteering,
  teleport,
  turnTo,
} from './api';
export { dash, isDashing, type DashOptions } from './dash';
export { avoidsGroundAt, isWalkingOffGround } from './ground';
export { registerGroundPrice, type GroundPrice, type GroundPriceProvider } from './ground-price'; // P1
export { ride, type RideOptions } from './ride'; // P1
export { isMoveHeld, isMoving, speedFactorOf, steerStateOf, steerVelocityOf } from './queries';
export {
  findPath,
  hasLineOfSight,
  pathCostBound,
  pathScratchCells,
  searchWindow,
  smoothPath,
  STEP_COST,
  straightReach,
  truncatePath,
  WINDOW_REQUIRED_CELLS,
  type AvoidedGround,
  type PathSearchFailure,
  type SearchWindow,
  type PathSearchLimits,
  type PathSearchResult,
} from './pathfinding';
export { findRoute, legTarget, routeLength, type LegTarget, type RouteSearchResult } from './route';
export {
  MOVEMENT_COMMANDS,
  MOVEMENT_ERRORS,
  type MovementError,
  type MoveToPayload,
  type PlanMoveOptions,
  type RouteEndCause,
  type RouteInfo,
  type SteerEndReason,
  type SteerPayload,
  type SteerState,
  type StopPayload,
  type StopReason,
  type TeleportReason,
} from './types';

export { PATH_SEARCH_SECTION, ROUTE_SEARCH_SECTION } from './constants';

export const movementModule: GameModule = {
  id: 'movement',
  dependsOn: ['spatial'],
  contentSchemas: {
    zones: z.record(z.string(), ZoneSchema),
    balance: z.looseObject({
      movement: BalanceSchema.shape.movement,
      hazards: BalanceSchema.shape.hazards,
      tide: BalanceSchema.shape.tide,
    }),
  },
  components: [
    MovePath,
    SearchCredit,
    MoveSpeed,
    Immobile,
    SpeedFactor,
    SpeedSources,
    Steer,
    MoveHold,
    GroundProof,
    Planted,
  ],
  commands: [moveToCommand, stopCommand, steerCommand, steerResetCommand],
  systems: [advanceSystem, steerSystem, routeSystem],
};
