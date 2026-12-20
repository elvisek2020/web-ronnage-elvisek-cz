import type { GameModule } from '../core';

/**
 * Modules active in the game. List order does not matter: createSimulation sorts by dependsOn
 * and breaks ties by module id, so system order and subscription order are the same whatever
 * the order here. To make module A run before an independent module B, declare the dependency.
 * M0 ships none; `_template` is intentionally not listed.
 */
export const GAME_MODULES: readonly GameModule[] = [];
