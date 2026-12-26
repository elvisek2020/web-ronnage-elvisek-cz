/**
 * Public API of `ai` for other modules (M5.1, docs/milestones/M5.1.md §6.3).
 */
import type { EntityId, SimContext, World } from '../../core';
import { isAlive } from '../vitals';
import { Brain, Dormant, March, SkillRest } from './components';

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

/**
 * R2.4: from now on another module leads the creature (`encounters`): it has no brain, so it does not stroll, turn to whoever hits it,
 * give up at its leash, heal at home or use a skill by itself. False for entities without a Brain.
 */
export function letGoOf(world: World, mob: EntityId): boolean {
  if (!world.exists(mob) || !world.has(mob, Brain)) return false;
  for (const def of [Brain, March, Dormant, SkillRest]) world.remove(mob, def);
  return true;
}

/** M6.2 (§7.2): true while the mob's last think was skipped by `balance.ai.dormancy`. */
export function isDormant(world: World, mob: EntityId): boolean {
  return world.exists(mob) && world.has(mob, Dormant);
}

/** M6.2 (§7.2, gauge `ronnage_mobs_dormant`): living mobs that are currently dormant. */
export function dormantMobCount(world: World): number {
  let count = 0;
  for (const mob of world.query(Dormant)) if (isAlive(world, mob)) count += 1;
  return count;
}
