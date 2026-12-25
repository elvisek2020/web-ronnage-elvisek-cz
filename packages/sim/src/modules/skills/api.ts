/**
 * M7 public API of `skills` (docs/milestones/M7.md §6.1, ADR 0031 §10–§12).
 */
import type { Skill } from '@ronnage/content-schema';
import type { CommandResult, EntityId, SimContext, World } from '../../core';
import { autoAttackTargetOf, startAutoAttack, stopAutoAttack } from '../combat';
import { isStaggered } from '../effects';
import { aimMark, endTraps, isFairMark, layMark } from '../marks';
import { stopMoving, stopSteering } from '../movement';
import { Player } from '../presence';
import { Level } from '../progression';
import { InZone, Position } from '../spatial';
import { mobTemplateOf } from '../spawn';
import { CombatStats, Dead, Faction, Health, Mana } from '../vitals';
import { endApproach, startApproach } from './approach';
import { areaAim } from './area';
import { Casting, SkillApproach, SkillCooldowns } from './components';
import { executeSkill, paySkill } from './execute';
import { distanceXZ, msOf } from './math';
import { SKILLS_ERRORS, type CooldownSnapshot, type UseSkillOptions } from './types';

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

/** The walk was started for exactly this use. */
function isWalkFor(walk: SkillApproach, skillId: string, target: EntityId): boolean {
  return walk.skillId === skillId && walk.target === target;
}

/**
 * True when the use has to walk (or goes on walking): the target is out of reach, or a walk for this
 * very use runs already (in reach it only waits for the GCD, and pressing the key again must not end
 * it with `cooldown`).
 */
function needsApproach(ctx: SimContext, caster: EntityId, skill: Skill, target: EntityId): boolean {
  const { world, content } = ctx;
  const walk = world.get(caster, SkillApproach);
  if (walk && isWalkFor(walk, skill.id, target)) return true;
  const reach = skill.range_m + content.balance.skills.range_tolerance_m;
  return distanceXZ(world.require(caster, Position), world.require(target, Position)) > reach;
}

/**
 * Uses a skill (M7.md §6.1.2): the checks in `SKILLS_ERRORS` order (actor, listed skill, level
 * (players), dead, casting, cooldown/GCD, MP (players), target, range `range_m +
 * balance.skills.range_tolerance_m`; M4.16: with `options.approach` a player walks into the range of
 * an `enemy` skill, see approach.ts, else out of range is refused; R2.1: a run too short, a mark nobody could leave), then: face the target, start the GCD, and either execute now (instant; M7.md §6.1.3) or start the cast (stop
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
  // 4. dead, 5. casting
  if (world.has(caster, Dead)) return reject(SKILLS_ERRORS.dead);
  if (world.has(caster, Casting)) return reject(SKILLS_ERRORS.casting);
  if (isStaggered(world, caster)) return reject(SKILLS_ERRORS.staggered);
  const now = clock.nowMs;
  // M4.16: a player far from an enemy walks there first; GCD and MP are checked on arrival.
  const maxS = content.balance.skills.approach_max_s;
  if (options.approach === true && player && skill.target === 'enemy' && maxS !== undefined) {
    const enemy = resolveTarget(world, caster, skill, options.targetId);
    if (typeof enemy === 'number' && needsApproach(ctx, caster, skill, enemy)) {
      const readyAtMs = world.get(caster, SkillCooldowns)?.bySkill[skillId]?.readyAtMs ?? 0;
      if (readyAtMs > now) return reject(SKILLS_ERRORS.cooldown);
      return startApproach(ctx, caster, skillId, enemy, options.seq ?? 0, maxS);
    }
  }
  // 6. cooldown + GCD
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
  const targetPosition = world.require(target, Position);
  const reach = skill.range_m + content.balance.skills.range_tolerance_m;
  if (target !== caster && distanceXZ(position, targetPosition) > reach) {
    return reject(SKILLS_ERRORS.out_of_range);
  }
  // R2.1: a run towards somebody who stands right here is no use.
  const run = skill.effects.find((effect) => effect.kind === 'dash');
  if (run && distanceXZ(position, targetPosition) < run.min_m) {
    return reject(SKILLS_ERRORS.too_close);
  }
  const lookAt = areaAim(ctx, caster, skill) ?? targetPosition;
  const heading =
    lookAt.x !== position.x || lookAt.z !== position.z
      ? Math.atan2(lookAt.x - position.x, lookAt.z - position.z)
      : position.heading;
  const castMs = msOf(skill.cast_time_s);
  // R2.1: the place of a mark is fixed now.
  const aim = skill.ground && aimMark(skill.ground, position, targetPosition, heading);
  if (aim && !isFairMark(ctx, caster, aim, castMs)) return reject(SKILLS_ERRORS.no_way_out);
  if (heading !== position.heading) {
    world.add(caster, Position, { x: position.x, z: position.z, heading });
  }
  // Accepted: a walk into range ends here (this very skill arrived, or another one replaces it); the
  // auto-attack it stopped goes on after the skill.
  const walk = world.get(caster, SkillApproach);
  let attackAfterWalk = walk?.resumeAttack ?? null;
  if (walk) {
    const arrived = isWalkFor(walk, skillId, target);
    // The character stands at this target now: it goes on hitting it, not the one it came from.
    if (arrived && attackAfterWalk !== null) attackAfterWalk = target;
    endApproach(ctx, caster, arrived ? 'used' : 'cancelled');
  }
  const seq = options.seq ?? 0;
  // The GCD starts now (also for casts).
  const gcdMs = msOf(content.balance.skills.gcd_s);
  const cooldowns = world.get(caster, SkillCooldowns);
  world.add(caster, SkillCooldowns, {
    gcdUntilMs: now + gcdMs,
    gcdTotalMs: gcdMs,
    bySkill: { ...(cooldowns?.bySkill ?? {}) },
  });
  const trap = skill.ground?.arm_s === undefined ? undefined : skill.ground;
  if (castMs <= 0) {
    if (aim && trap) {
      paySkill(ctx, caster, skill, target, seq);
      endTraps(ctx, caster, skillId);
      layMark(ctx, {
        ...aim,
        source: caster,
        skillId,
        warnMs: msOf(trap.arm_s ?? 0),
        waitMs: msOf(trap.wait_s ?? 0),
        leaves: trap.leaves,
      });
    } else {
      executeSkill(ctx, caster, skill, target, seq);
    }
    if (attackAfterWalk !== null && world.exists(caster)) {
      // A failure (target dead, gone) is ignored: the attack simply stays off.
      startAutoAttack(ctx, caster, attackAfterWalk, { seq: options.seq ?? walk?.seq ?? seq });
    }
    return { ok: true };
  }
  const resumeAttack = autoAttackTargetOf(world, caster) ?? attackAfterWalk;
  stopAutoAttack(ctx, caster, 'command');
  stopMoving(ctx, caster, 'halted');
  stopSteering(ctx, caster, 'superseded');
  const mark =
    aim &&
    layMark(ctx, {
      ...aim,
      source: caster,
      skillId,
      warnMs: castMs,
      leaves: skill.ground?.leaves,
    });
  world.add(caster, Casting, {
    skillId,
    target,
    startedMs: now,
    endsMs: now + castMs,
    seq,
    resumeAttack,
    ...(mark == null ? {} : { mark }),
  });
  bus.emit('skills.cast_started', { entity: caster, skillId, target, castMs, seq });
  return { ok: true };
}
