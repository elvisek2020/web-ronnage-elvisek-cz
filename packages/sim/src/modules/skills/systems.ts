import type { EntityId, SimContext, SystemDef } from '../../core';
import { startAutoAttack } from '../combat';
import { Player } from '../presence';
import { InZone, Position } from '../spatial';
import { Dead, Health, Mana } from '../vitals';
import { cancelCast } from './api';
import { Casting } from './components';
import { distanceXZ, executeSkill } from './execute';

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
  const { target } = casting;
  if (target !== entity) {
    const position = world.get(entity, Position);
    const targetPosition = world.exists(target) ? world.get(target, Position) : undefined;
    if (
      !position ||
      !targetPosition ||
      !world.has(target, Health) ||
      world.has(target, Dead) ||
      world.get(target, InZone)?.zoneId !== world.get(entity, InZone)?.zoneId
    ) {
      cancelCast(ctx, entity, 'target_lost');
      return;
    }
    const reach = skill.range_m + content.balance.skills.range_tolerance_m;
    if (distanceXZ(position, targetPosition) > reach) {
      cancelCast(ctx, entity, 'out_of_range');
      return;
    }
  }
  if (world.has(entity, Player) && (world.get(entity, Mana)?.mp ?? 0) < skill.mp_cost) {
    cancelCast(ctx, entity, 'no_mana');
    return;
  }
  world.remove(entity, Casting);
  bus.emit('skills.cast_ended', { entity, skillId: casting.skillId, result: 'completed' });
  executeSkill(ctx, entity, skill, target, casting.seq);
  if (casting.resumeAttack !== null && world.exists(entity) && !world.has(entity, Casting)) {
    // Failure (target dead, gone, out of reach) is ignored: the attack simply stays off.
    startAutoAttack(ctx, entity, casting.resumeAttack, { seq: casting.seq });
  }
}

/**
 * `skills.cast` (update, order 15 = after `combat.update` (10), before `effects.update` (20)):
 * completes every cast whose `endsMs <= clock.nowMs` (ascending entity id): re-checks the target
 * (gone, dead or in another zone → `target_lost`), the range (`out_of_range`) and the MP of
 * players (`no_mana`), then removes `Casting`, emits `skills.cast_ended {completed}`, executes the
 * skill (M7.md §6.1.3) and resumes the auto-attack the cast stopped (when still valid and not
 * dropped by a cleared selection, `combat.target_cleared`).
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
