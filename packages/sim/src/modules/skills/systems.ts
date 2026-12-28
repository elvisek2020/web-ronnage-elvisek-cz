import type { EntityId, SimContext, SystemDef } from '../../core';
import { isAttackHeld, planApproach } from '../combat';
import {
  dueLooseMarks,
  dueStrikes,
  GroundMark,
  landMark,
  sprungTraps,
  strikeAgain,
} from '../marks';
import { isWalkingOffGround, MovePath, stopMoving, stopSteering } from '../movement';
import { Player } from '../presence';
import { InZone, Position } from '../spatial';
import { Dead, Health, Mana } from '../vitals';
import { useSkill } from './api';
import { endApproach, isApproachable, refuseApproach } from './approach';
import { cancelCast, loseCastTarget, strikeOn } from './casts';
import { Casting, SkillApproach, SkillCooldowns } from './components';
import { strikeOf } from './deeper';
import { applySkill, executeSkill } from './execute';
import { skillAt } from './kit';
import { distanceXZ } from './math';
import { SKILLS_ERRORS, SKILLS_MODULE_ID, type SkillsError } from './types';

/** One tick of a walk into the range of a skill (M4.16). */
function walkIntoRange(ctx: SimContext, entity: EntityId): void {
  const { world, clock, content } = ctx;
  const walk = world.get(entity, SkillApproach);
  if (!walk) return; // dropped earlier in this run
  const { skillId, target, seq } = walk;
  const skill = skillAt(ctx, entity, skillId);
  if (!skill || world.has(entity, Dead) || !isApproachable(world, entity, target)) {
    endApproach(ctx, entity, 'cancelled');
    return;
  }
  // PV1: neither a step nor the skill, whose key was pressed before; it goes on afterwards.
  if (isAttackHeld(ctx, entity)) {
    if (world.get(entity, MovePath)?.by === SKILLS_MODULE_ID) stopMoving(ctx, entity, 'halted');
    return;
  }
  const position = world.require(entity, Position);
  const targetPosition = world.require(target, Position);
  const d = distanceXZ(position, targetPosition);
  const reach = skill.range_m + content.balance.skills.range_tolerance_m;
  if (d <= reach) {
    // M4.18: a step further when the walk would end on ground that hurts.
    if (isWalkingOffGround(ctx, entity, (p) => distanceXZ(p, targetPosition) <= reach)) return;
    if (world.has(entity, MovePath)) stopMoving(ctx, entity, 'halted');
    stopSteering(ctx, entity, 'superseded');
    const heading = Math.atan2(targetPosition.x - position.x, targetPosition.z - position.z);
    if (d > 0 && heading !== position.heading) {
      world.add(entity, Position, { x: position.x, z: position.z, heading });
    }
    // Arrived while the global cooldown runs: wait here for its end.
    if ((world.get(entity, SkillCooldowns)?.gcdUntilMs ?? 0) > clock.nowMs) return;
    // Ends the walk itself when accepted; a refusal (no mana) comes from here.
    const used = useSkill(ctx, entity, skillId, { targetId: target, seq });
    if (used.ok) return;
    refuseApproach(ctx, entity, used.reason as SkillsError);
    return;
  }
  const rules = content.balance.combat;
  if (d > rules.max_target_distance_m || clock.nowMs >= walk.untilMs) {
    refuseApproach(ctx, entity, SKILLS_ERRORS.out_of_range);
    return;
  }
  const step = planApproach(ctx, entity, target, walk, {
    by: SKILLS_MODULE_ID,
    seq,
    standOffM: Math.max(0, skill.range_m - rules.approach_margin_m),
  });
  if (step.kind === 'lost') {
    refuseApproach(ctx, entity, SKILLS_ERRORS.out_of_range);
  } else if (step.kind === 'planned') {
    const current = world.get(entity, SkillApproach);
    if (!current) return;
    world.add(entity, SkillApproach, {
      ...current,
      repathAtMs: step.repathAtMs,
      goal: step.goal,
    });
  }
}

/**
 * `skills.approach` (update, order 12 = after `combat.update` (10), before `skills.cast` (15)): for
 * every `SkillApproach` ascending: in reach halt, face the target, wait for the global cooldown and use
 * the skill; else walk on like the auto-attack (`planApproach` of `combat`, path by `skills`). No way,
 * farther than `combat.max_target_distance_m` or longer than `skills.approach_max_s` → `refused`
 * (`out_of_range`), and the auto-attack the walk stopped goes on.
 */
export const approachSystem: SystemDef = {
  id: 'skills.approach',
  phase: 'update',
  order: 12,
  run(ctx) {
    for (const entity of ctx.world.query(SkillApproach)) walkIntoRange(ctx, entity);
  },
};

/** Completes (or interrupts) the cast of one entity whose time is up. */
function completeCast(ctx: SimContext, entity: EntityId): void {
  const { world, bus, content } = ctx;
  const casting = world.get(entity, Casting);
  if (!casting) return;
  const skill = Object.hasOwn(content.skills, casting.skillId)
    ? content.skills[casting.skillId]
    : undefined;
  if (!skill || world.has(entity, Dead)) {
    cancelCast(ctx, entity, 'died');
    return;
  }
  const { target, mark } = casting;
  if (target !== entity && mark === undefined) {
    const position = world.get(entity, Position);
    const targetPosition = world.exists(target) ? world.get(target, Position) : undefined;
    if (
      !position ||
      !targetPosition ||
      !world.has(target, Health) ||
      world.has(target, Dead) ||
      world.get(target, InZone)?.zoneId !== world.get(entity, InZone)?.zoneId
    ) {
      loseCastTarget(ctx, entity, 'target_lost');
      return;
    }
    const reach = skill.range_m + content.balance.skills.range_tolerance_m;
    if (distanceXZ(position, targetPosition) > reach) {
      loseCastTarget(ctx, entity, 'out_of_range');
      return;
    }
  }
  if (world.has(entity, Player) && (world.get(entity, Mana)?.mp ?? 0) < skill.mp_cost) {
    cancelCast(ctx, entity, 'no_mana');
    return;
  }
  world.remove(entity, Casting);
  bus.emit('skills.cast_ended', { entity, skillId: casting.skillId, result: 'completed' });
  const { place, seq } = casting;
  if (mark === undefined) executeSkill(ctx, entity, skill, place, target, seq);
  else executeSkill(ctx, entity, skill, place, target, seq, strikeOf(ctx, mark, landMark));
  if (world.exists(entity) && !world.has(entity, Casting)) strikeOn(ctx, entity, casting);
}

/**
 * `skills.cast` (update, order 15 = after `combat.update` (10), before `effects.update` (20)):
 * completes every cast whose `endsMs <= clock.nowMs` (ascending entity id): re-checks the target
 * (gone, dead or in another zone → `target_lost`), the range (`out_of_range`) and the MP of
 * players (`no_mana`), then removes `Casting`, emits `skills.cast_ended {completed}`, executes the
 * skill (M7.md §6.1.3) and resumes the auto-attack the cast stopped (when still valid and not
 * dropped by a cleared selection, `combat.target_cleared`); a creature resumes it also when its target was lost or walked out of
 * range. R2.1: a cast with a mark on the ground does not ask for its target
 * or the range: it hits whoever stands inside now, after everybody has moved.
 */
export const castSystem: SystemDef = {
  id: 'skills.cast',
  phase: 'update',
  order: 15,
  run(ctx) {
    const now = ctx.clock.nowMs;
    for (const entity of ctx.world.query(Casting)) {
      const casting = ctx.world.get(entity, Casting);
      if (casting && casting.endsMs <= now) completeCast(ctx, entity);
    }
  },
};

/**
 * R2.1 `skills.traps` (update, order 16 = after everybody has moved and every cast of the tick has landed): a trap somebody
 * stands in does what its skill does, to everybody inside. R2.2: then the marks that strike again. HN: then those nobody casts (`strikeFrom`).
 */
export const trapsSystem: SystemDef = {
  id: 'skills.traps',
  phase: 'update',
  order: 16,
  run(ctx) {
    const { world, content } = ctx;
    for (const mark of sprungTraps(ctx)) {
      const { source, skillId } = world.require(mark, GroundMark);
      const hit = landMark(ctx, mark);
      const skill = content.skills[skillId];
      if (skill) applySkill(ctx, source, skill, source, hit);
    }
    for (const mark of dueStrikes(ctx)) {
      // A strike before it may have killed its owner.
      const laid = world.get(mark, GroundMark);
      const skill = laid && content.skills[laid.skillId];
      const hit = strikeOf(ctx, mark, strikeAgain);
      if (laid && skill) applySkill(ctx, laid.source, skill, laid.source, hit);
    }
    for (const { source, skillId, marks } of dueLooseMarks(ctx)) {
      // Whoever stands in two of them is struck once.
      const hit = new Set(marks.flatMap((mark) => landMark(ctx, mark)));
      const skill = content.skills[skillId];
      if (skill) {
        applySkill(
          ctx,
          source,
          skill,
          source,
          [...hit].sort((a, b) => a - b),
        );
      }
    }
  },
};
