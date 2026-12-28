/**
 * @internal Execution of a skill (M7.md §6.1.3): pay, cooldown, `skills.used`, then the effects in
 * list order. Shared by `useSkill` (instant skills) and the `skills.cast` system (completed casts).
 */
import type { Skill, SkillEffect } from '@ronnage/content-schema';
import { resolveSkillDamage, shieldAmount, skillHealAmount } from '@ronnage/shared';
import type { EntityId, SimContext } from '../../core';
import { mayMeet } from '../aoi';
import { isBranchSkill } from '../branches';
import { delaySwing } from '../combat';
import { applyEffect, cleanse, type EffectSpec } from '../effects';
import { dash } from '../movement';
import { Player } from '../presence';
import { InZone, Position } from '../spatial';
import { isStrongMob, mobTemplateOf } from '../spawn';
import {
  applyDamage,
  applyHeal,
  Faction,
  Health,
  isAlive,
  lethalHit,
  markInCombat,
  mayHelp,
  restoreVitals,
  setExposed,
  setShield,
  shieldHoldOf,
  type ShieldHold,
  spendMana,
} from '../vitals';
import { enemiesInArea, friendsInArea, jumpChain } from './area';
import { blink } from './blink';
import { breakCast, startCooldown } from './casts';
import {
  beginHold,
  boltGoesOn,
  comesBackTo,
  doesSwallow,
  isPassedOn,
  promiseSwift,
  pullTurned,
  shareOfBlow,
  shieldFromOf,
  staggerReturned,
} from './deeper';
import { readySkills } from './kit';
import { distanceXZ, msOf } from './math';
import { rememberRune, runesOn, takeAbsorbed } from './memory';
import { applyPeriodic, fighterOf, timed } from './periodic';
import { SKILLS_MODULE_ID } from './types';

/** What somebody else may not do for whoever has to fight alone (`vitals.mayHelp`). */
const HELPS: ReadonlySet<SkillEffect['kind']> = new Set([
  'heal',
  'hot',
  'buff',
  'shield',
  'mana',
  'cleanse',
]);

/** What one use of a skill knows of its own effects. */
interface Use {
  isMark: boolean;
  /** Whom it was used on; a blow may find more. */
  aimed: EntityId;
  seq: number;
  /** R3: how many the taunt of this use turned. */
  turned: number;
  /** P6: whom its blows hit, in their order. */
  struck: EntityId[];
  /** R3: whom the mark hit: the shield that took all of it, null = something got through. */
  held: Map<EntityId, ShieldHold | null>;
}

/** Taunt: hostile living entities around the caster, nearest first (ties: lower id). Returns whom it turned. */
function taunt(
  ctx: SimContext,
  caster: EntityId,
  skillId: string,
  effect: Extract<SkillEffect, { kind: 'taunt' }>,
): EntityId[] {
  const { world, bus } = ctx;
  const position = world.get(caster, Position);
  const zoneId = world.get(caster, InZone)?.zoneId;
  const own = world.get(caster, Faction)?.id;
  if (!position || zoneId === undefined || own === undefined) return [];
  const found: { entity: EntityId; d: number }[] = [];
  for (const entity of world.query(Faction, Position, InZone)) {
    if (entity === caster || world.get(entity, Faction)?.id === own) continue;
    if (world.get(entity, InZone)?.zoneId !== zoneId || !isAlive(world, entity)) continue;
    if (!mayMeet(world, caster, entity)) continue;
    const d = distanceXZ(position, world.require(entity, Position));
    if (d <= effect.radius_m) found.push({ entity, d });
  }
  found.sort((a, b) => a.d - b.d || a.entity - b.entity);
  const turned = found.slice(0, effect.max_targets).map(({ entity }) => entity);
  for (const entity of turned) {
    bus.emit('skills.taunted', { src: caster, mob: entity, skillId });
  }
  markInCombat(ctx, caster);
  return turned;
}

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
  use: Use,
): void {
  const { world, rng, bus, content } = ctx;
  const { isMark, seq } = use;
  if (effect.kind === 'taunt') {
    if (!isAlive(world, caster)) return;
    const turned = taunt(ctx, caster, skill.id, effect);
    use.turned = turned.length;
    pullTurned(ctx, caster, skill.id, turned);
    return;
  }
  if (effect.kind === 'ready') {
    if (use.turned >= (effect.if_turned ?? 0)) readySkills(ctx, caster, effect.skills);
    return;
  }
  if (effect.kind === 'exposed') {
    if (isAlive(world, caster)) setExposed(ctx, caster, effect.takes, msOf(effect.duration_s));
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
  // A cast that began before his fight, too.
  if (HELPS.has(effect.kind) && !mayHelp(world, caster, recipient)) return;
  const rules = content.balance;
  switch (effect.kind) {
    case 'damage': {
      const drawn = { miss: rng.next(), crit: rng.next(), variance: rng.next() };
      // R2.1: a mark neither misses nor crits (1 is below no chance); the rolls are drawn all the same.
      const rolls = isMark ? { ...drawn, miss: 1, crit: 1 } : drawn;
      // R3: every other rune that hit him lately makes it harder.
      const { per_rune } = effect;
      const factor = per_rune ? 1 + per_rune.share * runesOn(ctx, caster, recipient, per_rune) : 1;
      const blow = {
        ...effect,
        power: effect.power * factor,
        scaling: effect.scaling * factor,
      };
      // M4.15: `lethalHit` (staff one-hit mode) never draws from the rng.
      const outcome = lethalHit(
        ctx,
        caster,
        recipient,
        resolveSkillDamage(
          fighterOf(ctx, caster),
          { ...fighterOf(ctx, recipient), maxHp: world.require(recipient, Health).maxHp },
          blow,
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
        use.struck.push(recipient);
        if (effect.school === 'magic') {
          rememberRune(ctx, caster, recipient, skill, !isMark && recipient === use.aimed);
        }
        if (isMark) {
          // R3: asked before the shield is spent. One part of the blow that gets through is enough.
          const isWhole = outcome.absorbed > 0 && outcome.absorbed === outcome.dmg;
          const hold = isWhole ? shieldHoldOf(ctx, recipient) : undefined;
          if (use.held.get(recipient) !== null) use.held.set(recipient, hold ?? null);
        }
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
        ...(doesSwallow(ctx, caster, skill.id, effect)
          ? { swallows: { by: caster, untilMs: ctx.clock.nowMs + msOf(effect.duration_s) } }
          : {}),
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
      const passes = effect.kind === 'dot' && isPassedOn(ctx, caster, skill.id);
      applyPeriodic(ctx, caster, skill.id, effect, index, recipient, passes);
      return;
    }
    case 'interrupt': {
      if (!breakCast(ctx, recipient)) return;
      markInCombat(ctx, caster, recipient);
      markInCombat(ctx, recipient, caster);
      const durationMs = msOf(effect.stagger_s);
      const isStaggered = applyEffect(ctx, recipient, {
        ...timed({ skillId: skill.id }, index, 'debuff', caster, durationMs),
        stagger: true,
      });
      if (isStaggered) delaySwing(ctx, recipient, ctx.clock.nowMs + durationMs);
      return;
    }
    case 'shield': {
      const points = shieldAmount(fighterOf(ctx, caster), effect);
      const holds = effect.holds && {
        source: caster,
        skillId: skill.id,
        index,
        staggerMs: msOf(effect.holds.stagger_s),
      };
      const marks = { holds, from: shieldFromOf(ctx, caster, skill.id) };
      const isOn = setShield(ctx, recipient, points, msOf(effect.duration_s), marks);
      if (isOn && recipient === caster) beginHold(ctx, caster, skill.id);
      return;
    }
    case 'mana': {
      restoreVitals(ctx, recipient, { mp: effect.power });
      return;
    }
    case 'cleanse': {
      cleanse(ctx, recipient, effect.what);
      if (effect.immune_s === undefined) return;
      applyEffect(ctx, recipient, {
        ...timed({ skillId: skill.id }, index, 'buff', caster, msOf(effect.immune_s)),
        immune: effect.what,
      });
      return;
    }
  }
}

/**
 * R3 (`shield.holds`): the mark of `marker` went whole into such a shield, so it staggers, under the usual guard. After everything the mark
 * does, or a run along it would be over before it began.
 */
function staggerMarker(ctx: SimContext, marker: EntityId, held: Use['held']): void {
  const hold = [...held.values()].find((one) => one !== null);
  if (!hold || !isAlive(ctx.world, marker)) return;
  const { source, index, staggerMs } = hold;
  const isStaggered = applyEffect(ctx, marker, {
    // Whoever gave the shield may have left meanwhile.
    ...timed(hold, index, 'debuff', ctx.world.exists(source) ? source : null, staggerMs),
    stagger: true,
  });
  if (isStaggered) delaySwing(ctx, marker, ctx.clock.nowMs + staggerMs);
}

/**
 * What the skill costs, at the moment it happens: MP of a player, the cooldown of the button `place`, the next swing one tick later;
 * `skills.used`.
 */
export function paySkill(
  ctx: SimContext,
  caster: EntityId,
  skill: Skill,
  place: string,
  target: EntityId,
  seq: number,
): void {
  const { world, bus, clock, tickMs } = ctx;
  if (world.has(caster, Player)) spendMana(ctx, caster, skill.mp_cost);
  startCooldown(ctx, caster, skill, place);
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
 * drops one with an old number. R3: in a light (`ground.friends`) `inMark` are the friends it reaches now.
 */
export function applySkill(
  ctx: SimContext,
  caster: EntityId,
  skill: Skill,
  target: EntityId,
  inMark?: readonly EntityId[],
  seq = 0,
): void {
  const use: Use = {
    ...{ isMark: inMark !== undefined, aimed: target, seq, turned: 0, struck: [] },
    held: new Map(),
  };
  const helped = new Set<EntityId>(skill.ground?.friends ? inMark : []);
  const second = comesBackTo(ctx, caster, skill.id, target);
  let returned = 0;
  skill.effects.forEach((written, index) => {
    // R3: what the own shield took goes into the power, once for everybody the blow hits.
    let effect = written;
    if (written.kind === 'damage' && written.per_absorbed) {
      returned = takeAbsorbed(ctx, caster, written.per_absorbed);
      effect = { ...written, power: written.power + returned };
    }
    const on = (one: EntityId, what: SkillEffect = effect) =>
      applySkillEffect(ctx, caster, skill, what, index, one, use);
    if (effect.kind === 'damage' && effect.jump) {
      for (const { entity, share } of jumpChain(ctx, caster, target, effect.jump)) {
        on(entity, shareOfBlow(effect, share));
      }
      return;
    }
    if (
      (effect.kind === 'buff' || effect.kind === 'hot' || effect.kind === 'shield') &&
      effect.area
    ) {
      const whole = { ...effect, on: 'target' as const };
      for (const one of friendsInArea(ctx, caster, effect.area)) {
        on(one, whole);
        helped.add(one);
      }
      return;
    }
    const area = effect.kind === 'damage' ? effect.area : undefined;
    const isAimed = effect.kind !== 'taunt' && effect.kind !== 'dash' && effect.on === 'target';
    const many = area ? enemiesInArea(ctx, caster, area) : isAimed ? inMark : undefined;
    // P6: whom the blow finds behind its target, looked up before the first roll.
    const onward =
      effect.kind === 'damage' ? boltGoesOn(ctx, caster, skill.id, target, effect) : [];
    for (const one of many ?? [target]) on(one);
    for (const { entity, blow } of onward) on(entity, blow);
    if (second && effect.kind === 'damage') on(second.entity, shareOfBlow(effect, second.share));
    if (second && effect.kind === 'interrupt') on(second.entity);
  });
  if (returned > 0) staggerReturned(ctx, caster, skill.id, returned, use.struck);
  promiseSwift(ctx, caster, skill);
  if (use.held.size > 0) staggerMarker(ctx, caster, use.held);
  if (helped.size === 0 || !isBranchSkill(ctx.content, skill.id)) return;
  for (const dst of helped) {
    if (dst !== caster) ctx.bus.emit('skills.helped', { src: caster, dst, skillId: skill.id });
  }
}

/** Executes `skill` (M7.md §6.1.3): `paySkill`, then `applySkill`. */
export function executeSkill(
  ctx: SimContext,
  caster: EntityId,
  skill: Skill,
  place: string,
  target: EntityId,
  seq: number,
  inMark?: readonly EntityId[],
): void {
  paySkill(ctx, caster, skill, place, target, seq);
  applySkill(ctx, caster, skill, target, inMark, seq);
}
