/**
 * @internal Execution of a skill (M7.md §6.1.3): pay, cooldown, `skills.used`, then the effects in
 * list order. Shared by `useSkill` (instant skills) and the `skills.cast` system (completed casts).
 */
import type { Skill, SkillEffect } from '@ronnage/content-schema';
import { periodicAmount, resolveSkillDamage, shieldAmount, skillHealAmount } from '@ronnage/shared';
import type { EntityId, SimContext } from '../../core';
import { mayMeet } from '../aoi';
import { delaySwing } from '../combat';
import { applyEffect, cleanse, type EffectSpec } from '../effects';
import { dash } from '../movement';
import { Player } from '../presence';
import { InZone, Position } from '../spatial';
import { isStrongMob, mobTemplateOf } from '../spawn';
import {
  applyDamage,
  applyHeal,
  effectiveCombatStats,
  Faction,
  Health,
  isAlive,
  lethalHit,
  markInCombat,
  setShield,
  spendMana,
} from '../vitals';
import { enemiesInArea, friendsInArea, jumpChain } from './area';
import { blink } from './blink';
import { breakCast, startCooldown } from './casts';
import { distanceXZ, msOf } from './math';
import { SKILLS_MODULE_ID } from './types';

/** Attacker / defender numbers of the skill formulas from the effective combat stats. */
function fighterOf(ctx: SimContext, entity: EntityId) {
  const stats = effectiveCombatStats(ctx, entity);
  return {
    patk: stats?.patk ?? 0,
    pdef: stats?.pdef ?? 0,
    matk: stats?.matk ?? 0,
    mdef: stats?.mdef ?? 0,
    ...(stats?.critChance === undefined ? {} : { critChance: stats.critChance }),
  };
}

/** Taunt: hostile living entities around the caster, nearest first (ties: lower id). */
function taunt(
  ctx: SimContext,
  caster: EntityId,
  skillId: string,
  effect: Extract<SkillEffect, { kind: 'taunt' }>,
): void {
  const { world, bus } = ctx;
  const position = world.get(caster, Position);
  const zoneId = world.get(caster, InZone)?.zoneId;
  const own = world.get(caster, Faction)?.id;
  if (!position || zoneId === undefined || own === undefined) return;
  const found: { entity: EntityId; d: number }[] = [];
  for (const entity of world.query(Faction, Position, InZone)) {
    if (entity === caster || world.get(entity, Faction)?.id === own) continue;
    if (world.get(entity, InZone)?.zoneId !== zoneId || !isAlive(world, entity)) continue;
    if (!mayMeet(world, caster, entity)) continue;
    const d = distanceXZ(position, world.require(entity, Position));
    if (d <= effect.radius_m) found.push({ entity, d });
  }
  found.sort((a, b) => a.d - b.d || a.entity - b.entity);
  for (const { entity } of found.slice(0, effect.max_targets)) {
    bus.emit('skills.taunted', { src: caster, mob: entity, skillId });
  }
  markInCombat(ctx, caster);
}

/** A timed effect that changes no number and does not tick. */
const timed = (
  skill: Skill,
  index: number,
  kind: 'buff' | 'debuff',
  source: EntityId,
  durationMs: number,
): EffectSpec => ({
  skillId: skill.id,
  index,
  kind,
  source,
  durationMs,
  modifiers: [],
  root: false,
  perTick: 0,
  ticks: 0,
  intervalMs: 0,
});

/** R2.1: the run of a skill: along its own line on the ground, else towards the target; it ends `stop_m` before the end. */
function run(
  ctx: SimContext,
  caster: EntityId,
  skill: Skill,
  effect: Extract<SkillEffect, { kind: 'dash' }>,
  target: EntityId,
  seq: number,
): void {
  const { world } = ctx;
  const from = world.get(caster, Position);
  const shape = skill.ground?.shape;
  const to = world.exists(target) ? world.get(target, Position) : undefined;
  if (!from || !isAlive(world, caster)) return;
  let { heading } = from;
  let length = 0;
  if (shape?.kind === 'line') {
    length = shape.len;
  } else if (to) {
    heading = Math.atan2(to.x - from.x, to.z - from.z);
    length = distanceXZ(from, to);
  }
  const way = length - effect.stop_m;
  if (way <= 0) return;
  // Refused (held, a wall in front) = it stays where it is.
  dash(
    ctx,
    caster,
    { x: from.x + Math.sin(heading) * way, z: from.z + Math.cos(heading) * way },
    { speedMps: effect.speed_mps, by: SKILLS_MODULE_ID, seq },
  );
}

/**
 * R2.1: a strong creature (`isStrongMob`) is never held in place, or somebody could shoot it from afar for ever: it is only
 * slowed for the same time (`balance.skills.strong_root_factor`; without it a root is a root).
 */
function debuffOn(
  { world, content }: SimContext,
  recipient: EntityId,
  effect: Extract<SkillEffect, { kind: 'debuff' }>,
): Pick<EffectSpec, 'root' | 'modifiers'> {
  const { root, modifiers } = effect;
  const factor = content.balance.skills.strong_root_factor;
  const template = root ? mobTemplateOf(world, content, recipient) : undefined;
  if (factor === undefined || !template || !isStrongMob(template)) return { root, modifiers };
  return { root: false, modifiers: [...modifiers, { stat: 'move_speed', factor }] };
}

/** One effect of a skill (M7.md §6.1.3 step 5). */
function applySkillEffect(
  ctx: SimContext,
  caster: EntityId,
  skill: Skill,
  effect: SkillEffect,
  index: number,
  target: EntityId,
  { isMark, seq }: { isMark: boolean; seq: number },
): void {
  const { world, rng, bus, content } = ctx;
  if (effect.kind === 'taunt') {
    if (isAlive(world, caster)) taunt(ctx, caster, skill.id, effect);
    return;
  }
  if (effect.kind === 'dash') {
    run(ctx, caster, skill, effect, target, seq);
    return;
  }
  if (effect.kind === 'blink') {
    if (isAlive(world, caster)) blink(ctx, caster, skill.id, effect.distance_m);
    return;
  }
  const recipient = effect.on === 'self' ? caster : target;
  if (!isAlive(world, recipient)) return;
  const rules = content.balance;
  switch (effect.kind) {
    case 'damage': {
      const drawn = { miss: rng.next(), crit: rng.next(), variance: rng.next() };
      // R2.1: a mark neither misses nor crits (1 is below no chance); the rolls are drawn all the same.
      const rolls = isMark ? { ...drawn, miss: 1, crit: 1 } : drawn;
      // M4.15: `lethalHit` (staff one-hit mode) never draws from the rng.
      const outcome = lethalHit(
        ctx,
        caster,
        recipient,
        resolveSkillDamage(
          fighterOf(ctx, caster),
          { ...fighterOf(ctx, recipient), maxHp: world.require(recipient, Health).maxHp },
          effect,
          rolls,
          { combat: rules.combat, skills: rules.skills },
        ),
      );
      bus.emit('skills.hit', {
        src: caster,
        dst: recipient,
        skillId: skill.id,
        dmg: outcome.dmg - outcome.absorbed,
        crit: outcome.crit,
        miss: outcome.miss,
        killed: outcome.killed,
        ...(isMark ? { mark: true as const } : {}),
        ...(outcome.absorbed > 0 ? { absorbed: outcome.absorbed } : {}),
      });
      if (outcome.miss) {
        markInCombat(ctx, caster, recipient);
        markInCombat(ctx, recipient, caster);
      } else {
        applyDamage(ctx, recipient, outcome.dmg, caster);
      }
      return;
    }
    case 'heal': {
      const amount = skillHealAmount(fighterOf(ctx, caster), effect, rng.next(), {
        skills: rules.skills,
      });
      const restored = applyHeal(ctx, recipient, amount, caster);
      if (restored > 0) {
        bus.emit('skills.healed', {
          src: caster,
          dst: recipient,
          skillId: skill.id,
          amount: restored,
        });
      }
      return;
    }
    case 'buff':
    case 'debuff': {
      applyEffect(ctx, recipient, {
        skillId: skill.id,
        index,
        kind: effect.kind,
        source: caster,
        durationMs: msOf(effect.duration_s),
        ...(effect.kind === 'debuff'
          ? debuffOn(ctx, recipient, effect)
          : { root: false, modifiers: effect.modifiers }),
        perTick: 0,
        ticks: 0,
        intervalMs: 0,
      });
      if (effect.kind === 'debuff') {
        markInCombat(ctx, caster, recipient);
        markInCombat(ctx, recipient, caster);
      }
      return;
    }
    case 'dot':
    case 'hot': {
      const perTick = periodicAmount(
        effect.kind,
        fighterOf(ctx, caster),
        fighterOf(ctx, recipient),
        effect,
        { combat: rules.combat },
      );
      const intervalMs = msOf(effect.interval_s);
      applyEffect(ctx, recipient, {
        skillId: skill.id,
        index,
        kind: effect.kind,
        source: caster,
        durationMs: effect.ticks * intervalMs,
        modifiers: [],
        root: false,
        perTick,
        ticks: effect.ticks,
        intervalMs,
      });
      if (effect.kind === 'dot') {
        markInCombat(ctx, caster, recipient);
        markInCombat(ctx, recipient, caster);
      }
      return;
    }
    case 'interrupt': {
      if (!breakCast(ctx, recipient)) return;
      markInCombat(ctx, caster, recipient);
      markInCombat(ctx, recipient, caster);
      const durationMs = msOf(effect.stagger_s);
      const isStaggered = applyEffect(ctx, recipient, {
        ...timed(skill, index, 'debuff', caster, durationMs),
        stagger: true,
      });
      if (isStaggered) delaySwing(ctx, recipient, ctx.clock.nowMs + durationMs);
      return;
    }
    case 'shield': {
      const points = shieldAmount(fighterOf(ctx, caster), effect);
      setShield(ctx, recipient, points, msOf(effect.duration_s));
      return;
    }
    case 'cleanse': {
      cleanse(ctx, recipient, effect.what);
      if (effect.immune_s === undefined) return;
      applyEffect(ctx, recipient, {
        ...timed(skill, index, 'buff', caster, msOf(effect.immune_s)),
        immune: effect.what,
      });
      return;
    }
  }
}

/** What the skill costs, at the moment it happens: MP of a player, the cooldown, the next swing one tick later; `skills.used`. */
export function paySkill(
  ctx: SimContext,
  caster: EntityId,
  skill: Skill,
  target: EntityId,
  seq: number,
): void {
  const { world, bus, clock, tickMs } = ctx;
  if (world.has(caster, Player)) spendMana(ctx, caster, skill.mp_cost);
  startCooldown(ctx, caster, skill);
  delaySwing(ctx, caster, clock.nowMs + tickMs);
  bus.emit('skills.used', { entity: caster, skillId: skill.id, target, seq });
}

/**
 * Every effect in list order (recipient = the caster for `on: self` and taunts, else the target; effects on a recipient that
 * is no longer alive are skipped). Damage always draws three rng values (miss, crit, variance), a heal one, everything
 * else none.
 *
 * R2.1: `inMark` = whom a mark on the ground hits, ascending (maybe nobody), a blow with an `area` finds its own: every
 * effect goes over all of them before the next one, in place of `target`. R2.2: a blow with a `jump` goes on in the order of its
 * way, a buff or a hot with an `area` helps the caster and its people. `seq` of the use goes to the path of a run: a client
 * drops one with an old number.
 */
export function applySkill(
  ctx: SimContext,
  caster: EntityId,
  skill: Skill,
  target: EntityId,
  inMark?: readonly EntityId[],
  seq = 0,
): void {
  const use = { isMark: inMark !== undefined, seq };
  skill.effects.forEach((effect, index) => {
    const on = (one: EntityId, what: SkillEffect = effect) =>
      applySkillEffect(ctx, caster, skill, what, index, one, use);
    if (effect.kind === 'damage' && effect.jump) {
      for (const { entity, share } of jumpChain(ctx, caster, target, effect.jump)) {
        on(entity, { ...effect, power: effect.power * share, scaling: effect.scaling * share });
      }
      return;
    }
    if ((effect.kind === 'buff' || effect.kind === 'hot') && effect.area) {
      const whole = { ...effect, on: 'target' as const };
      for (const one of friendsInArea(ctx, caster, effect.area)) on(one, whole);
      return;
    }
    const area = effect.kind === 'damage' ? effect.area : undefined;
    const isAimed = effect.kind !== 'taunt' && effect.kind !== 'dash' && effect.on === 'target';
    const many = area ? enemiesInArea(ctx, caster, area) : isAimed ? inMark : undefined;
    for (const one of many ?? [target]) on(one);
  });
}

/** Executes `skill` (M7.md §6.1.3): `paySkill`, then `applySkill`. */
export function executeSkill(
  ctx: SimContext,
  caster: EntityId,
  skill: Skill,
  target: EntityId,
  seq: number,
  inMark?: readonly EntityId[],
): void {
  paySkill(ctx, caster, skill, target, seq);
  applySkill(ctx, caster, skill, target, inMark, seq);
}
