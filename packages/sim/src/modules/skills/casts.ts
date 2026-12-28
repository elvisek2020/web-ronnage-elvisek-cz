/** The running cast of an entity and its ends (M7.md §6.1.4). */
import type { Skill } from '@ronnage/content-schema';
import type { EntityId, SimContext, World } from '../../core';
import { startAutoAttack } from '../combat';
import { cancelMark } from '../marks';
import { Mob } from '../spawn';
import { Casting, SkillCooldowns } from './components';
import { msOf } from './math';
import type { CastEndReason, CastState } from './types';

/** @internal The skill's own cooldown runs in full from now on the button `place` (none with `cooldown_s` 0). */
export function startCooldown(
  { world, clock }: SimContext,
  entity: EntityId,
  skill: Skill,
  place: string,
): void {
  const totalMs = msOf(skill.cooldown_s);
  if (totalMs <= 0) return;
  const cooldowns = world.get(entity, SkillCooldowns) ?? {
    gcdUntilMs: 0,
    gcdTotalMs: 0,
    bySkill: {},
  };
  world.add(entity, SkillCooldowns, {
    ...cooldowns,
    bySkill: {
      ...cooldowns.bySkill,
      [place]: { readyAtMs: clock.nowMs + totalMs, totalMs },
    },
  });
}

/** The running cast of `entity`, null when none. */
export function castingOf(world: World, entity: EntityId): CastState | null {
  const casting = world.exists(entity) ? world.get(entity, Casting) : undefined;
  if (!casting) return null;
  const { skillId, target, startedMs, endsMs, seq } = casting;
  return { skillId, target, startedMs, endsMs, seq };
}

/**
 * Interrupts the running cast (removes `Casting`, emits `skills.cast_ended {interrupted,
 * reason}`); false when not casting. MP is not spent, the skill cooldown does not start, the GCD
 * keeps running, the stopped auto-attack is not resumed. R2.1: its mark is gone from the ground.
 */
export function cancelCast(ctx: SimContext, entity: EntityId, reason: CastEndReason): boolean {
  const { world, bus } = ctx;
  if (!world.exists(entity)) return false;
  const casting = world.get(entity, Casting);
  if (!casting) return false;
  world.remove(entity, Casting);
  if (casting.mark !== undefined) cancelMark(ctx, casting.mark);
  bus.emit('skills.cast_ended', {
    entity,
    skillId: casting.skillId,
    result: 'interrupted',
    reason,
  });
  return true;
}

/**
 * R2.1: whom the entity attacks once its running cast is over (a taunt in the middle of it), null = nobody. The cast itself
 * goes on. False when it does not cast.
 */
export function attackAfterCast(
  { world }: Pick<SimContext, 'world'>,
  entity: EntityId,
  target: EntityId | null,
): boolean {
  const casting = world.exists(entity) ? world.get(entity, Casting) : undefined;
  if (!casting) return false;
  world.add(entity, Casting, { ...casting, resumeAttack: target });
  return true;
}

/**
 * R2.1: an `interrupt` hits the entity. A cast that says `interruptible` is over: its mark is gone, its full cooldown runs,
 * and the entity goes on attacking whom it attacked before. False when it casts nothing that can be broken.
 */
export function breakCast(ctx: SimContext, entity: EntityId): boolean {
  const { world, content } = ctx;
  const casting = world.exists(entity) ? world.get(entity, Casting) : undefined;
  if (!casting || !Object.hasOwn(content.skills, casting.skillId)) return false;
  const skill = content.skills[casting.skillId];
  if (skill?.interruptible !== true) return false;
  startCooldown(ctx, entity, skill, casting.place);
  cancelCast(ctx, entity, 'interrupted');
  strikeOn(ctx, entity, casting);
  return true;
}

/**
 * The auto-attack the cast stopped goes on. Without it a creature would take its enemy for lost and go home. Failure (target
 * dead, gone, out of reach) is ignored: the attack simply stays off.
 */
export function strikeOn(
  ctx: SimContext,
  entity: EntityId,
  { resumeAttack, seq }: Pick<Casting, 'resumeAttack' | 'seq'>,
): void {
  if (resumeAttack !== null) startAutoAttack(ctx, entity, resumeAttack, { seq });
}

/**
 * The cast of `entity` has nobody to land on any more: its target walked out of range, fell or is gone. A creature strikes on at
 * whom it would have struck after it; a player decides alone what comes next.
 */
export function loseCastTarget(
  ctx: SimContext,
  entity: EntityId,
  reason: Extract<CastEndReason, 'out_of_range' | 'target_lost'>,
): void {
  const { world } = ctx;
  const casting = world.get(entity, Casting);
  if (!casting) return;
  cancelCast(ctx, entity, reason);
  if (world.has(entity, Mob)) strikeOn(ctx, entity, casting);
}
