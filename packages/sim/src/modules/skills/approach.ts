/**
 * M4.16 (ADR 0031 addendum, docs/milestones/M4.16.md §3): the walk of a player into the range of an
 * `enemy` skill. `useSkill` starts it, the system `skills.approach` leads it and uses the skill on
 * arrival, `subscribeSkills` drops it on every other own intent.
 */
import type { CommandResult, EntityId, SimContext, World } from '../../core';
import { autoAttackTargetOf, startAutoAttack, stopAutoAttack } from '../combat';
import { isMoveHeld, MovePath, stopMoving, stopSteering } from '../movement';
import { InZone, Position } from '../spatial';
import { Dead, Health } from '../vitals';
import { SkillApproach } from './components';
import { distanceXZ, msOf } from './math';
import {
  SKILLS_ERRORS,
  SKILLS_MODULE_ID,
  type SkillApproachEnd,
  type SkillApproachState,
  type SkillsError,
} from './types';

/** The walk of `entity` into the range of a skill, null when none. */
export function skillApproachOf(world: World, entity: EntityId): SkillApproachState | null {
  const walk = world.exists(entity) ? world.get(entity, SkillApproach) : undefined;
  return walk ? { skillId: walk.skillId, target: walk.target, seq: walk.seq } : null;
}

/**
 * @internal The target can still be walked to: it exists, lives and stands in the walker's zone.
 */
export function isApproachable(world: World, walker: EntityId, target: EntityId): boolean {
  return (
    world.exists(target) &&
    world.has(target, Position) &&
    world.has(target, Health) &&
    !world.has(target, Dead) &&
    world.get(target, InZone)?.zoneId === world.get(walker, InZone)?.zoneId
  );
}

/**
 * @internal Starts the walk (every check of `useSkill` that does not wait for the arrival is done).
 * Refused without any change: `held` (seated: stand up first) and `out_of_range` beyond
 * `combat.max_target_distance_m`. Asking again for the same skill and target keeps the walk and takes
 * the new `seq` and a new time limit. The first path is planned by the system in the same tick.
 */
export function startApproach(
  ctx: SimContext,
  caster: EntityId,
  /** The button (R3), whatever it is now. */
  skillId: string,
  target: EntityId,
  seq: number,
  maxS: number,
): CommandResult {
  const { world, bus, clock, content } = ctx;
  if (isMoveHeld(world, caster)) return { ok: false, reason: SKILLS_ERRORS.held };
  const d = distanceXZ(world.require(caster, Position), world.require(target, Position));
  if (d > content.balance.combat.max_target_distance_m) {
    return { ok: false, reason: SKILLS_ERRORS.out_of_range };
  }
  const running = world.get(caster, SkillApproach);
  const again = running?.skillId === skillId && running.target === target;
  const resumeAttack = autoAttackTargetOf(world, caster) ?? running?.resumeAttack ?? null;
  if (running && !again) endApproach(ctx, caster, 'cancelled');
  // Before the component exists, so these stops never cancel the walk they make room for.
  stopSteering(ctx, caster, 'superseded');
  stopAutoAttack(ctx, caster, 'command');
  world.add(caster, SkillApproach, {
    skillId,
    target,
    seq,
    untilMs: clock.nowMs + msOf(maxS),
    repathAtMs: 0,
    goal: null,
    resumeAttack,
  });
  bus.emit('skills.approach_started', { entity: caster, skillId, target, seq });
  return { ok: true };
}

/**
 * @internal Ends the walk (its own path too) and emits `skills.approach_ended`. Returns what it was,
 * undefined (no event) without one.
 */
export function endApproach(
  ctx: SimContext,
  entity: EntityId,
  end: SkillApproachEnd,
  error?: SkillsError,
): SkillApproach | undefined {
  const { world, bus } = ctx;
  const walk = world.exists(entity) ? world.get(entity, SkillApproach) : undefined;
  if (!walk) return undefined;
  world.remove(entity, SkillApproach);
  if (world.get(entity, MovePath)?.by === SKILLS_MODULE_ID) stopMoving(ctx, entity, 'halted');
  const { skillId, target, seq } = walk;
  bus.emit('skills.approach_ended', {
    entity,
    skillId,
    target,
    seq,
    end,
    ...(error === undefined ? {} : { error }),
  });
  return walk;
}

/**
 * @internal Refuses the walk on the way or on arrival. The auto-attack it stopped goes on, so that the
 * refusal costs the player nothing; when that is not possible any more, the attack simply stays off.
 */
export function refuseApproach(ctx: SimContext, entity: EntityId, error: SkillsError): void {
  const walk = endApproach(ctx, entity, 'refused', error);
  if (walk && walk.resumeAttack !== null) {
    startAutoAttack(ctx, entity, walk.resumeAttack, { seq: walk.seq });
  }
}
