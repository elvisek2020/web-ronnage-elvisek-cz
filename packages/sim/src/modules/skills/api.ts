/**
 * M7 public API of `skills` (docs/milestones/M7.md §6.1, ADR 0031 §10–§12).
 */
import type { MarkPlace, Skill } from '@ronnage/content-schema';
import type { CommandResult, EntityId, SimContext, World } from '../../core';
import { mayMeet } from '../aoi';
import { autoAttackTargetOf, startAutoAttack, stopAutoAttack } from '../combat';
import { isStaggered, isStopped } from '../effects';
import { aimMark, endTraps, isFairMark, layMark } from '../marks';
import { hasLineOfSight, Immobile, stopMoving, stopSteering, turnTo } from '../movement';
import { Player } from '../presence';
import { Level } from '../progression';
import { InZone, navGridFor, Position } from '../spatial';
import { mobTemplateOf } from '../spawn';
import { CombatStats, Dead, Faction, Health, Mana, mayHelp, Rising } from '../vitals';
import { endApproach, startApproach } from './approach';
import { areaAim, weakestFriend } from './area';
import { Casting, SkillApproach, SkillCooldowns } from './components';
import { takeSwift } from './deeper';
import { executeSkill, paySkill } from './execute';
import { listedSkillsOf, skillAt } from './kit';
import { distanceXZ, msOf } from './math';
import {
  SKILLS_ERRORS,
  type CooldownSnapshot,
  type SkillsError,
  type UseSkillOptions,
} from './types';

/**
 * Skills `entity` can use now: a player's class `skills` with `level_required <= level`
 * (`progression.Level`, 1 when absent), in class order; a mob's template `skills` (no level
 * rule); empty for anything else or unknown classes. Unknown skill ids are skipped. R3: the buttons (places), whatever an
 * answer has made of them.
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

/** Running cooldowns and GCD of `entity` relative to `nowMs` (empty snapshot when none), by button (R3: `place`). */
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

const reject = (reason: string): CommandResult => ({ ok: false, reason });

/**
 * @internal Resolves and checks the target of `skill` for `caster` (M7.md §6.1.2 step 8):
 * the entity id or a reject reason.
 */
function resolveTarget(
  ctx: SimContext,
  caster: EntityId,
  skill: Skill,
  targetId: EntityId | undefined,
): EntityId | string {
  const { world } = ctx;
  if (skill.target === 'self') return caster;
  // R3: whoever needs it most, whatever is selected.
  if (skill.ally === 'weakest') return weakestFriend(ctx, caster, skill.range_m);
  if (skill.target === 'ally' && (targetId === undefined || targetId === caster)) return caster;
  if (targetId === undefined) return SKILLS_ERRORS.no_target;
  if (!Number.isInteger(targetId) || !world.exists(targetId)) return SKILLS_ERRORS.not_found;
  // R2.4: a private one of somebody else is not there at all.
  if (!mayMeet(world, caster, targetId)) return SKILLS_ERRORS.not_found;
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
      return world.has(targetId, Rising) ? SKILLS_ERRORS.not_risen : SKILLS_ERRORS.invalid_target;
    }
  } else if (own === undefined || own !== other || !world.has(targetId, Player)) {
    return SKILLS_ERRORS.invalid_target;
  }
  if (world.has(targetId, Dead)) return SKILLS_ERRORS.target_dead;
  if (skill.target === 'ally' && !mayHelp(world, caster, targetId))
    return SKILLS_ERRORS.fights_alone;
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
function needsApproach(
  ctx: SimContext,
  caster: EntityId,
  place: string,
  skill: Skill,
  target: EntityId,
): boolean {
  const { world, content } = ctx;
  const walk = world.get(caster, SkillApproach);
  if (walk && isWalkFor(walk, place, target)) return true;
  const reach = skill.range_m + content.balance.skills.range_tolerance_m;
  return distanceXZ(world.require(caster, Position), world.require(target, Position)) > reach;
}

/** R2.2 (`only_if`): works on a weak target, or on a staggered one when it says so. Always true without the condition. */
function isRipe(world: World, { only_if }: Skill, target: EntityId): boolean {
  if (!only_if) return true;
  const { hp, maxHp } = world.require(target, Health);
  return (
    hp / maxHp < only_if.hp_below || (only_if.or_staggered === true && isStaggered(world, target))
  );
}

/** R2.2: can the caster run (`dash`) straight to `stop_m` before the target? Else it would strike from afar or pay for nothing. */
function isRunOpen(
  { world, content }: Pick<SimContext, 'world' | 'content'>,
  caster: EntityId,
  to: Position,
  stopM: number,
): boolean {
  if (world.has(caster, Immobile)) return false;
  const from = world.require(caster, Position);
  const share = 1 - stopM / distanceXZ(from, to);
  if (share <= 0) return true;
  const end = { x: from.x + (to.x - from.x) * share, z: from.z + (to.z - from.z) * share };
  return hasLineOfSight(navGridFor(content, world.require(caster, InZone).zoneId), from, end);
}

/**
 * What the skill itself has against this living target now, null = nothing: a run towards somebody who stands right here (R2.1),
 * or without a straight way there, a blow that waits for a weak target (R2.2). Also for scripts, before they press.
 */
export function targetRefusal(
  ctx: Pick<SimContext, 'world' | 'content'>,
  caster: EntityId,
  skill: Skill,
  target: EntityId,
): SkillsError | null {
  const { world } = ctx;
  const to = world.require(target, Position);
  // Along its own line on the ground it runs wherever the target stands: nobody is safe from it in its shadow.
  const run = skill.ground ? undefined : skill.effects.find(({ kind }) => kind === 'dash');
  if (run?.kind === 'dash' && distanceXZ(world.require(caster, Position), to) < run.min_m) {
    return SKILLS_ERRORS.too_close;
  }
  if (run?.kind === 'dash' && !isRunOpen(ctx, caster, to, run.stop_m)) return SKILLS_ERRORS.no_run;
  return isRipe(world, skill, target) ? null : SKILLS_ERRORS.not_yet;
}

/**
 * Uses a skill (M7.md §6.1.2): the checks in `SKILLS_ERRORS` order (actor, listed skill, level
 * (players), dead, casting, cooldown/GCD, MP (players), target, range `range_m +
 * balance.skills.range_tolerance_m`; M4.16: with `options.approach` a player walks into the range of
 * an `enemy` skill, see approach.ts, else out of range is refused; R2.1: a run too short, R2.2: one no
 * straight way is open for, a target not weak enough, R2.1: a mark nobody could leave), then: face the target, start the GCD, and either execute now (instant; M7.md §6.1.3) or start the cast (stop
 * the auto-attack and remember it for the resume, stop the path and steering, THEN add `Casting`
 * and emit `skills.cast_started`). Used by the `skills.use` command (players) and by `ai` (mobs:
 * no MP, no level rule).
 *
 * R3 (ADR 0093): `skillId` is the button (`place`): whether it is known and from which level, its cooldown and the walk into range belong to
 * it. Everything else is asked of the skill it is now (`skillFormOf`), which casts, effects, blows and marks carry too.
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
  const button = Object.hasOwn(content.skills, skillId) ? content.skills[skillId] : undefined;
  const skill = skillAt(ctx, caster, skillId);
  if (!button || !skill || !(options.led || listedSkillsOf(ctx, caster).includes(skillId))) {
    return reject(SKILLS_ERRORS.unknown_skill);
  }
  const player = world.has(caster, Player);
  // 3. level (players)
  if (player && (world.get(caster, Level)?.level ?? 1) < button.level_required) {
    return reject(SKILLS_ERRORS.level_too_low);
  }
  // 4. dead, 5. casting
  if (world.has(caster, Dead)) return reject(SKILLS_ERRORS.dead);
  if (world.has(caster, Casting)) return reject(SKILLS_ERRORS.casting);
  if (isStopped(world, caster)) return reject(SKILLS_ERRORS.staggered);
  const now = clock.nowMs;
  // M4.16: a player far from an enemy walks there first; GCD and MP are checked on arrival.
  const maxS = content.balance.skills.approach_max_s;
  if (options.approach === true && player && skill.target === 'enemy' && maxS !== undefined) {
    const enemy = resolveTarget(ctx, caster, skill, options.targetId);
    if (typeof enemy === 'number' && needsApproach(ctx, caster, skillId, skill, enemy)) {
      const readyAtMs = world.get(caster, SkillCooldowns)?.bySkill[skillId]?.readyAtMs ?? 0;
      if (readyAtMs > now) return reject(SKILLS_ERRORS.cooldown);
      if (!isRipe(world, skill, enemy)) return reject(SKILLS_ERRORS.not_yet);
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
  const target = resolveTarget(ctx, caster, skill, options.targetId);
  if (typeof target === 'string') return reject(target);
  // 9. range
  const position = world.require(caster, Position);
  const targetPosition = world.require(target, Position);
  const reach = skill.range_m + content.balance.skills.range_tolerance_m;
  if (target !== caster && distanceXZ(position, targetPosition) > reach) {
    return reject(SKILLS_ERRORS.out_of_range);
  }
  const against = targetRefusal(ctx, caster, skill, target);
  if (against !== null) return reject(against);
  const lookAt = areaAim(ctx, caster, skill) ?? targetPosition;
  const heading =
    lookAt.x !== position.x || lookAt.z !== position.z
      ? Math.atan2(lookAt.x - position.x, lookAt.z - position.z)
      : position.heading;
  const castMs = msOf(skill.cast_time_s);
  // R2.1: the place of a mark is fixed now.
  const middle = skill.ground?.at === 'near' ? (options.near ?? targetPosition) : targetPosition;
  const aim = skill.ground && aimMark(skill.ground, position, middle, heading);
  if (aim && !isFairMark(ctx, caster, aim, castMs, options.clods)) {
    return reject(SKILLS_ERRORS.no_way_out);
  }
  turnTo(world, caster, heading);
  // Accepted: a walk into range ends here (this very skill arrived, or another one replaces it); the
  // auto-attack it stopped goes on after the skill.
  const walk = world.get(caster, SkillApproach);
  const arrived = walk !== undefined && isWalkFor(walk, skillId, target);
  let attackAfterWalk = walk?.resumeAttack ?? null;
  if (walk) {
    // The character stands at this target now: it goes on hitting it, not the one it came from.
    if (arrived && attackAfterWalk !== null) attackAfterWalk = target;
    endApproach(ctx, caster, arrived ? 'used' : 'cancelled');
  }
  const seq = options.seq ?? 0;
  const { ground } = skill;
  const people = ground?.friends ? (ground.max_targets ?? Infinity) : undefined;
  const onGround = {
    ...(ground?.pulses === undefined || ground.every_s === undefined
      ? {}
      : { pulses: { count: ground.pulses, everyMs: msOf(ground.every_s) } }),
    ...(ground?.max_targets === undefined || people !== undefined
      ? {}
      : { limit: { most: ground.max_targets, target } }),
    ...(people === undefined ? {} : { friends: people }),
  };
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
    // R2.2: a run of a player is a way of his own to the target, so the attack comes along, or he would run back to the old one.
    const runs = player && !skill.ground && skill.effects.some(({ kind }) => kind === 'dash');
    if (runs) {
      attackAfterWalk ??= autoAttackTargetOf(world, caster);
      // The client follows the path of a skill only once it is told that the skill moves the character (`skill_approach`).
      if (!arrived) bus.emit('skills.approach_started', { entity: caster, skillId, target, seq });
    }
    if (aim && trap) {
      paySkill(ctx, caster, skill, skillId, target, seq);
      endTraps(ctx, caster, skill.id);
      layMark(ctx, {
        ...aim,
        source: caster,
        skillId: skill.id,
        warnMs: msOf(trap.arm_s ?? 0),
        waitMs: msOf(trap.wait_s ?? 0),
        leaves: trap.leaves,
        ...onGround,
      });
    } else {
      executeSkill(ctx, caster, skill, skillId, target, seq);
      // R2.2: a `blink` ends the attack a walk had stopped too, or it would lead the character right back.
      const at = world.get(caster, Position);
      const away = at?.x !== position.x || at.z !== position.z;
      if (away && skill.effects.some(({ kind }) => kind === 'blink')) attackAfterWalk = null;
    }
    if (runs && !arrived) {
      bus.emit('skills.approach_ended', { entity: caster, skillId, target, seq, end: 'used' });
    }
    if (attackAfterWalk !== null && world.exists(caster)) {
      const attack = (whom: EntityId): boolean =>
        startAutoAttack(ctx, caster, whom, { seq: options.seq ?? walk?.seq ?? seq }).ok;
      // A failure (target dead, gone) is ignored: the attack simply stays off, or after a run goes on where it was.
      if (!(runs && attack(target))) attack(attackAfterWalk);
    }
    return { ok: true };
  }
  const resumeAttack = autoAttackTargetOf(world, caster) ?? attackAfterWalk;
  // P6 (`next_cast_at_once`): it begins as ever and `skills.cast` ends it in this very step.
  const takesMs = takeSwift(ctx, caster) ? 0 : castMs;
  stopAutoAttack(ctx, caster, 'command');
  stopMoving(ctx, caster, 'halted');
  stopSteering(ctx, caster, 'superseded');
  const mark =
    aim &&
    layMark(ctx, {
      ...aim,
      source: caster,
      skillId: skill.id,
      warnMs: takesMs,
      leaves: skill.ground?.leaves,
      ...onGround,
      ...(ground?.hardens ? { hardens: ground.hardens, feet: targetPosition } : {}),
      ...(ground?.glow ? { glow: ground.glow, clods: options.clods ?? [] } : {}),
    });
  world.add(caster, Casting, {
    skillId: skill.id,
    place: skillId,
    target,
    startedMs: now,
    endsMs: now + takesMs,
    seq,
    resumeAttack,
    ...(mark == null ? {} : { mark }),
  });
  bus.emit('skills.cast_started', {
    entity: caster,
    skillId: skill.id,
    target,
    castMs: takesMs,
    seq,
  });
  return { ok: true };
}

/**
 * HN (ADR 0103, `encounter` specials with `from`): the mark of a skill comes out of several places at once and not from the hands of `source`: no cast,
 * no pause between its blows, nothing it does ends them but its own end (`cancelLooseMarks`). `cast_time_s` is the warning as ever; when it is over the
 * skill does what it does, to everybody inside, once. Trusted: only from whoever leads the creature. `no_way_out` like `useSkill`.
 */
export function strikeFrom(
  ctx: SimContext,
  source: EntityId,
  skillId: string,
  places: readonly MarkPlace[],
): CommandResult {
  const { content } = ctx;
  const skill = Object.hasOwn(content.skills, skillId) ? content.skills[skillId] : undefined;
  if (!skill?.ground) return reject(SKILLS_ERRORS.unknown_skill);
  const { shape, leaves } = skill.ground;
  const warnMs = msOf(skill.cast_time_s);
  const marks = places.map(({ at, face }) => ({
    ...{ shape, x: at.x, z: at.z },
    heading: Math.atan2(face.x - at.x, face.z - at.z),
  }));
  const isFair = marks.every((mark, i) =>
    isFairMark(
      ctx,
      source,
      mark,
      warnMs,
      [],
      marks.filter((_, other) => other !== i),
    ),
  );
  if (!isFair) return reject(SKILLS_ERRORS.no_way_out);
  for (const mark of marks) layMark(ctx, { ...mark, source, skillId, warnMs, leaves, loose: true });
  return { ok: true };
}
