/**
 * @internal Execution of a skill (M7.md §6.1.3): pay, cooldown, `skills.used`, then the effects in
 * list order. Shared by `useSkill` (instant skills) and the `skills.cast` system (completed casts).
 */
import type { Skill, SkillEffect } from '@ronnage/content-schema';
import { periodicAmount, resolveSkillDamage, skillHealAmount } from '@ronnage/shared';
import type { EntityId, SimContext } from '../../core';
import { delaySwing } from '../combat';
import { applyEffect } from '../effects';
import { Player } from '../presence';
import { InZone, Position } from '../spatial';
import {
  applyDamage,
  applyHeal,
  effectiveCombatStats,
  Faction,
  isAlive,
  lethalHit,
  markInCombat,
  spendMana,
} from '../vitals';
import { SkillCooldowns } from './components';

/** Seconds from content → whole simulated milliseconds. */
export function msOf(seconds: number): number {
  return Math.round(seconds * 1000);
}

/** Centre-to-centre distance in the XZ plane. */
export function distanceXZ(a: { x: number; z: number }, b: { x: number; z: number }): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  return Math.sqrt(dx * dx + dz * dz);
}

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
    const d = distanceXZ(position, world.require(entity, Position));
    if (d <= effect.radius_m) found.push({ entity, d });
  }
  found.sort((a, b) => a.d - b.d || a.entity - b.entity);
  for (const { entity } of found.slice(0, effect.max_targets)) {
    bus.emit('skills.taunted', { src: caster, mob: entity, skillId });
  }
  markInCombat(ctx, caster);
}

/** One effect of a skill (M7.md §6.1.3 step 5). */
function applySkillEffect(
  ctx: SimContext,
  caster: EntityId,
  skill: Skill,
  effect: SkillEffect,
  index: number,
  target: EntityId,
): void {
  const { world, rng, bus, content } = ctx;
  if (effect.kind === 'taunt') {
    if (isAlive(world, caster)) taunt(ctx, caster, skill.id, effect);
    return;
  }
  const recipient = effect.on === 'self' ? caster : target;
  if (!isAlive(world, recipient)) return;
  const rules = content.balance;
  switch (effect.kind) {
    case 'damage': {
      const rolls = { miss: rng.next(), crit: rng.next(), variance: rng.next() };
      // M4.15: `lethalHit` (staff one-hit mode) never draws from the rng.
      const outcome = lethalHit(
        ctx,
        caster,
        recipient,
        resolveSkillDamage(fighterOf(ctx, caster), fighterOf(ctx, recipient), effect, rolls, {
          combat: rules.combat,
          skills: rules.skills,
        }),
      );
      bus.emit('skills.hit', {
        src: caster,
        dst: recipient,
        skillId: skill.id,
        dmg: outcome.dmg,
        crit: outcome.crit,
        miss: outcome.miss,
        killed: outcome.killed,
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
        modifiers: effect.modifiers,
        root: effect.kind === 'debuff' && effect.root,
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
  }
}

/**
 * Executes `skill` (M7.md §6.1.3): players pay `mp_cost`; `cooldown_s > 0` starts the skill's
 * cooldown; the next auto-attack swing waits at least one tick (`delaySwing`); `skills.used`;
 * then every effect in list order (recipient = the caster for `on: self` and taunts, else the
 * target; effects on a recipient that is no longer alive are skipped). Damage always draws three
 * rng values (miss, crit, variance), a heal one, everything else none.
 */
export function executeSkill(
  ctx: SimContext,
  caster: EntityId,
  skill: Skill,
  target: EntityId,
  seq: number,
): void {
  const { world, bus, clock, tickMs } = ctx;
  const now = clock.nowMs;
  if (world.has(caster, Player)) spendMana(ctx, caster, skill.mp_cost);
  const cooldownMs = msOf(skill.cooldown_s);
  if (cooldownMs > 0) {
    const cooldowns = world.get(caster, SkillCooldowns) ?? {
      gcdUntilMs: 0,
      gcdTotalMs: 0,
      bySkill: {},
    };
    world.add(caster, SkillCooldowns, {
      ...cooldowns,
      bySkill: {
        ...cooldowns.bySkill,
        [skill.id]: { readyAtMs: now + cooldownMs, totalMs: cooldownMs },
      },
    });
  }
  delaySwing(ctx, caster, now + tickMs);
  bus.emit('skills.used', { entity: caster, skillId: skill.id, target, seq });
  skill.effects.forEach((effect, index) => {
    applySkillEffect(ctx, caster, skill, effect, index, target);
  });
}
