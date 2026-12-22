/**
 * Public API of `ai` for other modules (M5.1, docs/milestones/M5.1.md §6.3).
 */
import type { EntityId, SimContext } from '../../core';
import { Brain, March } from './components';

/**
 * M5.1: gives a mob a march goal (invasions) or clears it (null). A marching mob behaves like any
 * mob (aggro scan, fight back, pack call, flee, leash) but instead of wandering around its home it
 * walks to the goal: while idle and not moving it sets its home to its current position and plans a
 * path to the goal (`planMove`, `by: 'ai'`, template `move_speed`); within `MARCH_ARRIVED_M` of the
 * goal it stops marching and wanders around the goal (home = goal). Leash and return-home use the
 * home of the moment the fight started, so after a fight it resumes the march from there.
 * Returns false for entities without a Brain (component `ai.march`).
 */
export function setMarchGoal(
  ctx: SimContext,
  mob: EntityId,
  goal: { x: number; z: number } | null,
): boolean {
  const { world } = ctx;
  if (!world.exists(mob) || !world.has(mob, Brain)) return false;
  if (goal === null) world.remove(mob, March);
  else world.add(mob, March, { x: goal.x, z: goal.z });
  return true;
}
