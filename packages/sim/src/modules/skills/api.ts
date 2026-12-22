/**
 * M7 public API of `skills` (docs/milestones/M7.md §6.1, ADR 0031 §10–§12).
 */
import type { Skill } from '@ronnage/content-schema';
import type { CommandResult, EntityId, SimContext, World } from '../../core';
import { autoAttackTargetOf, stopAutoAttack } from '../combat';
import { stopMoving, stopSteering } from '../movement';
import { Player } from '../presence';
import { Level } from '../progression';
import { InZone, Position } from '../spatial';
import { mobTemplateOf } from '../spawn';
import { CombatStats, Dead, Faction, Health, Mana } from '../vitals';
import { Casting, SkillCooldowns } from './components';
import { distanceXZ, executeSkill, msOf } from './execute';
import {
  SKILLS_ERRORS,
  type CastEndReason,
  type CastState,
  type CooldownSnapshot,
  type UseSkillOptions,
} from './types';

/**
 * Skills `entity` can use now: a player's class `skills` with `level_required <= level`
 * (`progression.Level`, 1 when absent), in class order; a mob's template `skills` (no level
 * rule); empty for anything else or unknown classes. Unknown skill ids are skipped.
 */
export function knownSkillsOf(
  ctx: Pick<SimContext, 'world' | 'content'>,
  entity: EntityId,
): string[] {
  const { world, content } = ctx;
  if (!world.exists(entity)) return [];
  const player = world.get(entity, Player);
  if (player) {
    if (!Object.hasOwn(content.classes, player.classId)) return [];
    const level = world.get(entity, Level)?.level ?? 1;
    return (content.classes[player.classId]?.skills ?? []).filter(
      (id) =>
        Object.hasOwn(content.skills, id) &&
        (content.skills[id]?.level_required ?? Infinity) <= level,
    );
  }
  const template = mobTemplateOf(world, content, entity);
  return template ? template.skills.filter((id) => Object.hasOwn(content.skills, id)) : [];
}

/** Running cooldowns and GCD of `entity` relative to `nowMs` (empty snapshot when none). */
export function cooldownsOf(world: World, entity: EntityId, nowMs: number): CooldownSnapshot {
  const cooldowns = world.exists(entity) ? world.get(entity, SkillCooldowns) : undefined;
  if (!cooldowns) return { gcdMs: 0, gcdTotalMs: 0, entries: [] };
  const gcdMs = Math.max(0, cooldowns.gcdUntilMs - nowMs);
  const entries = Object.keys(cooldowns.bySkill)
    .sort()
    .flatMap((skillId) => {
      const entry = cooldowns.bySkill[skillId];
      const remainingMs = entry ? entry.readyAtMs - nowMs : 0;
      return entry && remainingMs > 0 ? [{ skillId, remainingMs, totalMs: entry.totalMs }] : [];
    });
  return { gcdMs, gcdTotalMs: gcdMs > 0 ? cooldowns.gcdTotalMs : 0, entries };
}

/** True when neither the skill's cooldown nor the GCD runs at `nowMs` (AI, tests). */
export function isSkillReady(
  world: World,
  entity: EntityId,
  skillId: string,
  nowMs: number,
): boolean {
  const cooldowns = world.exists(entity) ? world.get(entity, SkillCooldowns) : undefined;
  if (!cooldowns) return true;
  if (cooldowns.gcdUntilMs > nowMs) return false;
  return (cooldowns.bySkill[skillId]?.readyAtMs ?? 0) <= nowMs;
}

/**
 * M7 review fix (security-1): re-applies cooldowns a character carried out of the world
 * (`skills.restore_cooldowns`, the room keeps them across a leave and rejoin): every entry with
 * `remainingMs > 0` (and the GCD) runs again from `clock.nowMs`; a cooldown already running for
 * longer is kept. `totalMs` is clamped to at least `remainingMs`. False for a missing entity.
 */
export function restoreCooldowns(
  ctx: Pick<SimContext, 'world' | 'clock'>,
  entity: EntityId,
  snapshot: CooldownSnapshot,
): boolean {
  const { world, clock } = ctx;
  if (!world.exists(entity)) return false;
  const now = clock.nowMs;
  const current = world.get(entity, SkillCooldowns);
  const bySkill = { ...(current?.bySkill ?? {}) };
  for (const { skillId, remainingMs, totalMs } of snapshot.entries) {
    if (!(remainingMs > 0)) continue;
    const readyAtMs = now + remainingMs;
    if ((bySkill[skillId]?.readyAtMs ?? 0) >= readyAtMs) continue;
    bySkill[skillId] = { readyAtMs, totalMs: Math.max(totalMs, remainingMs) };
  }
  let gcdUntilMs = current?.gcdUntilMs ?? 0;
  let gcdTotalMs = current?.gcdTotalMs ?? 0;
  if (snapshot.gcdMs > 0 && now + snapshot.gcdMs > gcdUntilMs) {
    gcdUntilMs = now + snapshot.gcdMs;
    gcdTotalMs = Math.max(snapshot.gcdTotalMs, snapshot.gcdMs);
  }
  world.add(entity, SkillCooldowns, { gcdUntilMs, gcdTotalMs, bySkill });
  return true;
}

/** The running cast of `entity`, null when none. */
export function castingOf(world: World, entity: EntityId): CastState | null {
  const casting = world.exists(entity) ? world.get(entity, Casting) : undefined;
  if (!casting) return null;
  const { skillId, target, startedMs, endsMs, seq } = casting;
  return { skillId, target, startedMs, endsMs, seq };
}

/** Skills listed for `entity` regardless of level: class `skills` / mob template `skills`. */
function listedSkillsOf(ctx: Pick<SimContext, 'world' | 'content'>, entity: EntityId): string[] {
  const { world, content } = ctx;
  const player = world.get(entity, Player);
  if (player) {
    if (!Object.hasOwn(content.classes, player.classId)) return [];
    return content.classes[player.classId]?.skills ?? [];
  }
  return mobTemplateOf(world, content, entity)?.skills ?? [];
}

const reject = (reason: string): CommandResult => ({ ok: false, reason });

/**
 * @internal Resolves and checks the target of `skill` for `caster` (M7.md §6.1.2 step 8):
 * the entity id or a reject reason.
 */
function resolveTarget(
  world: World,
  caster: EntityId,
  skill: Skill,
  targetId: EntityId | undefined,
): EntityId | string {
  if (skill.target === 'self') return caster;
  if (skill.target === 'ally' && (targetId === undefined || targetId === caster)) return caster;
  if (targetId === undefined) return SKILLS_ERRORS.no_target;
  if (!Number.isInteger(targetId) || !world.exists(targetId)) return SKILLS_ERRORS.not_found;
  const zone = world.get(caster, InZone)?.zoneId;
  if (
    !world.has(targetId, Health) ||
    !world.has(targetId, Position) ||
    world.get(targetId, InZone)?.zoneId !== zone
  ) {
    return SKILLS_ERRORS.not_found;
  }
  const own = world.get(caster, Faction)?.id;
  const other = world.get(targetId, Faction)?.id;
  if (skill.target === 'enemy') {
    if (targetId === caster || own === undefined || other === undefined || own === other) {
      return SKILLS_ERRORS.invalid_target;
    }
  } else if (own === undefined || own !== other || !world.has(targetId, Player)) {
    return SKILLS_ERRORS.invalid_target;
  }
  if (world.has(targetId, Dead)) return SKILLS_ERRORS.target_dead;
  return targetId;
}

/**
 * Uses a skill (M7.md §6.1.2): the checks in `SKILLS_ERRORS` order (actor, listed skill, level
 * (players), dead, casting, cooldown/GCD, MP (players), target, range `range_m +
 * balance.skills.range_tolerance_m`; out of range is refused, never walked into), then: face the
 * target, start the GCD, and either execute now (instant; M7.md §6.1.3) or start the cast (stop
 * the auto-attack and remember it for the resume, stop the path and steering, THEN add `Casting`
 * and emit `skills.cast_started`). Used by the `skills.use` command (players) and by `ai` (mobs:
 * no MP, no level rule).
 */
export function useSkill(
  ctx: SimContext,
  caster: EntityId,
  skillId: string,
  options: UseSkillOptions = {},
): CommandResult {
  const { world, bus, clock, content } = ctx;
  // 1. caster
  if (
    !world.exists(caster) ||
    !world.has(caster, Position) ||
    !world.has(caster, InZone) ||
    !world.has(caster, Health) ||
    !world.has(caster, CombatStats)
  ) {
    return reject(SKILLS_ERRORS.invalid_actor);
  }
  // 2. skill of the class / template
  const skill = Object.hasOwn(content.skills, skillId) ? content.skills[skillId] : undefined;
  if (!skill || !listedSkillsOf(ctx, caster).includes(skillId)) {
    return reject(SKILLS_ERRORS.unknown_skill);
  }
  const player = world.has(caster, Player);
  // 3. level (players)
  if (player && (world.get(caster, Level)?.level ?? 1) < skill.level_required) {
    return reject(SKILLS_ERRORS.level_too_low);
  }
  // 4. dead, 5. casting, 6. cooldown + GCD
  if (world.has(caster, Dead)) return reject(SKILLS_ERRORS.dead);
  if (world.has(caster, Casting)) return reject(SKILLS_ERRORS.casting);
  const now = clock.nowMs;
  if (!isSkillReady(world, caster, skillId, now)) return reject(SKILLS_ERRORS.cooldown);
  // 7. MP (players; mobs never pay)
  if (player && (world.get(caster, Mana)?.mp ?? 0) < skill.mp_cost) {
    return reject(SKILLS_ERRORS.no_mana);
  }
  // 8. target
  const target = resolveTarget(world, caster, skill, options.targetId);
  if (typeof target === 'string') return reject(target);
  // 9. range
  const position = world.require(caster, Position);
  if (target !== caster) {
    const targetPosition = world.require(target, Position);
    const reach = skill.range_m + content.balance.skills.range_tolerance_m;
    if (distanceXZ(position, targetPosition) > reach) return reject(SKILLS_ERRORS.out_of_range);
    if (targetPosition.x !== position.x || targetPosition.z !== position.z) {
      const heading = Math.atan2(targetPosition.x - position.x, targetPosition.z - position.z);
      if (heading !== position.heading) {
        world.add(caster, Position, { x: position.x, z: position.z, heading });
      }
    }
  }
  // Accepted: the GCD starts now (also for casts).
  const seq = options.seq ?? 0;
  const gcdMs = msOf(content.balance.skills.gcd_s);
  const cooldowns = world.get(caster, SkillCooldowns);
  world.add(caster, SkillCooldowns, {
    gcdUntilMs: now + gcdMs,
    gcdTotalMs: gcdMs,
    bySkill: { ...(cooldowns?.bySkill ?? {}) },
  });
  const castMs = msOf(skill.cast_time_s);
  if (castMs <= 0) {
    executeSkill(ctx, caster, skill, target, seq);
    return { ok: true };
  }
  const resumeAttack = autoAttackTargetOf(world, caster);
  stopAutoAttack(ctx, caster, 'command');
  stopMoving(ctx, caster, 'halted');
  stopSteering(ctx, caster, 'superseded');
  world.add(caster, Casting, {
    skillId,
    target,
    startedMs: now,
    endsMs: now + castMs,
    seq,
    resumeAttack,
  });
  bus.emit('skills.cast_started', { entity: caster, skillId, target, castMs, seq });
  return { ok: true };
}

/**
 * Interrupts the running cast (removes `Casting`, emits `skills.cast_ended {interrupted,
 * reason}`); false when not casting. MP is not spent, the skill cooldown does not start, the GCD
 * keeps running, the stopped auto-attack is not resumed.
 */
export function cancelCast(ctx: SimContext, entity: EntityId, reason: CastEndReason): boolean {
  const { world, bus } = ctx;
  if (!world.exists(entity)) return false;
  const casting = world.get(entity, Casting);
  if (!casting) return false;
  world.remove(entity, Casting);
  bus.emit('skills.cast_ended', {
    entity,
    skillId: casting.skillId,
    result: 'interrupted',
    reason,
  });
  return true;
}
