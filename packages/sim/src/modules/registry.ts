import type { GameModule } from '../core';
import { aiModule } from './ai';
import { aoiModule } from './aoi';
import { combatModule } from './combat';
import { gmModule } from './gm';
import { locomotionModule } from './locomotion';
import { movementModule } from './movement';
import { presenceModule } from './presence';
import { progressionModule } from './progression';
import { spatialModule } from './spatial';
import { spawnModule } from './spawn';
import { vitalsModule } from './vitals';

/**
 * Modules active in the game. List order does not matter: createSimulation sorts by dependsOn
 * and breaks ties by module id, so system order and subscription order are the same whatever
 * the order here. To make module A run before an independent module B, declare the dependency.
 * `_template` is intentionally not listed.
 */
export const GAME_MODULES: readonly GameModule[] = [
  spatialModule,
  presenceModule,
  movementModule,
  aoiModule,
  vitalsModule,
  combatModule,
  locomotionModule,
  spawnModule,
  aiModule,
  progressionModule,
  // M4.7: GM world effects (teleport); resolves after aoi (ties by id).
  gmModule,
];
