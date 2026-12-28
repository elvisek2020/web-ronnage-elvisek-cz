/**
 * @internal P6 (docs/milestones/P6.md §3): what the ranks IV to VI add to a button. One word of the content, one function here; `execute.ts`, `api.ts`,
 * `systems.ts` and `subscriptions.ts` only call them (`one_rune_is_enough` is a line of `runesOn`, memory.ts).
 *
 * The rule is asked for in the moment it matters and never remembered: whoever gives a lent answer back has none from the next step on. Without
 * rank 4 nothing here draws a number, tells anybody anything or leaves a trace: what an effect or a shield says for a rule (`passes`, `swallows`,
 * `swift`, `Shield.from`) is only put on by somebody who has it.
 */
import type { BranchRuleKind, BranchRuleOf, Skill, SkillEffect } from '@ronnage/content-schema';
import type { EntityId, SimContext } from '../../core';
import { answerNowOf, ruleOfKind, skillFormOf } from '../branches';
import { delaySwing } from '../combat';
import {
  ActiveEffects,
  applyEffect,
  effectKey,
  effectsOf,
  removeEffect,
  renewEffect,
  spendSwallow,
} from '../effects';
import { GroundMark, type landMark } from '../marks';
import { dash } from '../movement';
import { Player } from '../presence';
import { Position } from '../spatial';
import { isStrongMob, mobTemplateOf } from '../spawn';
import { hasFought, isAlive, isFoughtOver, setExposed, type ShieldFrom } from '../vitals';
import { isEnemyOf, jumpChain } from './area';
import { breakCast, castingOf } from './casts';
import { listedSkillsOf, readySkills } from './kit';
import { distanceXZ, msOf } from './math';
import { memoryOf, runesOn, store } from './memory';
import { applyPeriodic, timed } from './periodic';
import { SKILLS_MODULE_ID } from './types';

/**
 * Effects of a rule carry the name of the button and an index no effect of a skill has, so the two lie side by side. Not the wound that is passed on:
 * it is the wound of the button.
 */
const RULE_INDEX = 10;
/** Somebody this little farther than where the pull would end is near enough (m). */
const LEAST_PULL_M = 1;

type Damage = Extract<SkillEffect, { kind: 'damage' }>;
type Asking = Pick<SimContext, 'world' | 'content'>;

/** The rule of this kind on whichever button of the character it lies, with the skill of that button. */
function ruleAmong<K extends BranchRuleKind>(
  ctx: Asking,
  entity: EntityId,
  kind: K,
): { form: string; rule: BranchRuleOf<K> } | null {
  if (answerNowOf(ctx.world, entity) === null) return null;
  for (const place of listedSkillsOf(ctx, entity)) {
    const form = skillFormOf(ctx, entity, place);
    const rule = ruleOfKind(ctx, entity, form, kind);
    if (rule) return { form, rule };
  }
  return null;
}

/** A blow with a share of its strength. */
export const shareOfBlow = (blow: Damage, share: number): Damage => ({
  ...blow,
  power: blow.power * share,
  scaling: blow.scaling * share,
});

const isOrdinary = ({ world, content }: Asking, entity: EntityId): boolean => {
  const template = mobTemplateOf(world, content, entity);
  return template !== undefined && !isStrongMob(template);
};

/**
 * An ordinary creature staggers, under the one guard all staggers share. A cast that can be broken is broken, with the guard too; one that cannot
 * goes on, and its caster is spared.
 */
function staggerOrdinary(
  ctx: SimContext,
  entity: EntityId,
  source: EntityId,
  skillId: string,
  staggerS: number,
): void {
  if (!isAlive(ctx.world, entity) || !isOrdinary(ctx, entity)) return;
  breakCast(ctx, entity);
  if (castingOf(ctx.world, entity)) return;
  const ms = msOf(staggerS);
  const isStaggered = applyEffect(ctx, entity, {
    ...timed({ skillId }, RULE_INDEX, 'debuff', source, ms),
    stagger: true,
  });
  if (isStaggered) delaySwing(ctx, entity, ctx.clock.nowMs + ms);
}

// --- Hradba

/** `held_readies`, `broken_staggers`: whose shield this is, when its giver has a rule that looks after it. */
export function shieldFromOf(
  ctx: SimContext,
  caster: EntityId,
  skillId: string,
): ShieldFrom | undefined {
  const isAsked =
    ruleOfKind(ctx, caster, skillId, 'held_readies') !== null ||
    ruleAmong(ctx, caster, 'broken_staggers') !== null;
  return isAsked ? { source: caster, skillId } : undefined;
}

/** `held_readies`: the caster took the shield herself, the count begins. */
export function beginHold(ctx: SimContext, caster: EntityId, skillId: string): void {
  if (!ruleOfKind(ctx, caster, skillId, 'held_readies')) return;
  store(ctx.world, caster, { ...memoryOf(ctx.world, caster), held: { skillId, points: 0 } });
}

/** `held_readies`: the shield `from` took so much from the body of `entity`. Once for each press. */
export function countHeld(
  ctx: SimContext,
  entity: EntityId,
  from: ShieldFrom,
  points: number,
): void {
  const { world } = ctx;
  const memory = memoryOf(world, entity);
  const { held } = memory;
  if (!held || from.source !== entity || from.skillId !== held.skillId) return;
  const rule = ruleOfKind(ctx, entity, held.skillId, 'held_readies');
  if (!rule) return;
  const sum = held.points + points;
  const isFull = sum >= rule.from;
  store(world, entity, { ...memory, held: isFull ? undefined : { ...held, points: sum } });
  if (isFull) readySkills(ctx, entity, rule.skills);
}

/** `turned_pulled`: ordinary ones the taunt turned slide to her in one straight line; it ends at the first closed cell. */
export function pullTurned(
  ctx: SimContext,
  caster: EntityId,
  skillId: string,
  turned: readonly EntityId[],
): void {
  const { world } = ctx;
  const rule = ruleOfKind(ctx, caster, skillId, 'turned_pulled');
  if (!rule) return;
  const to = world.require(caster, Position);
  for (const entity of turned) {
    if (!isAlive(world, entity) || !isOrdinary(ctx, entity)) continue;
    breakCast(ctx, entity);
    // A mark never loses its caster: whoever still casts stays where it is.
    if (castingOf(world, entity)) continue;
    const from = world.require(entity, Position);
    const m = distanceXZ(from, to);
    if (m < rule.stop_m + LEAST_PULL_M) continue;
    const share = (m - rule.stop_m) / m;
    const end = { x: from.x + (to.x - from.x) * share, z: from.z + (to.z - from.z) * share };
    // Refused (held, planted, a wall in front) = it stays.
    dash(ctx, entity, end, { speedMps: rule.speed_mps, by: SKILLS_MODULE_ID });
  }
}

/** `returned_staggers`: the blow gave so many points back and hit these. */
export function staggerReturned(
  ctx: SimContext,
  caster: EntityId,
  skillId: string,
  returned: number,
  struck: readonly EntityId[],
): void {
  const rule = ruleOfKind(ctx, caster, skillId, 'returned_staggers');
  if (!rule || returned < rule.from) return;
  for (const entity of struck) staggerOrdinary(ctx, entity, caster, skillId, rule.stagger_s);
}

// --- Břit

/** `fallen_passes`: does this wound tell when its bearer dies? */
export const isPassedOn = (ctx: SimContext, caster: EntityId, skillId: string): boolean =>
  ruleOfKind(ctx, caster, skillId, 'fallen_passes') !== null;

/**
 * `fallen_passes`: the bearer of the wound died; the nearest that fight already and have no such wound yet get a whole new one. A wound of
 * somebody else is left alone: there is room for one only, and with his he would lose the buttons it gives back.
 */
export function passWound(
  ctx: SimContext,
  fallen: EntityId,
  caster: EntityId,
  skillId: string,
  index: number,
): void {
  const { world, content } = ctx;
  const rule = ruleOfKind(ctx, caster, skillId, 'fallen_passes');
  const wound = content.skills[skillId]?.effects[index];
  if (!rule || wound?.kind !== 'dot' || !isAlive(world, caster)) return;
  const key = effectKey(skillId, index);
  const at = world.require(fallen, Position);
  const near = world
    .query(Position)
    .map((entity) => ({ entity, m: distanceXZ(at, world.require(entity, Position)) }))
    // The cheapest question first: the zone has over a thousand creatures.
    .filter(
      ({ entity, m }) =>
        m <= rule.within_m &&
        isEnemyOf(ctx, caster, entity) &&
        isFoughtOver(world, entity) &&
        !effectsOf(world, entity).some((one) => one.key === key),
    )
    .sort((a, b) => a.m - b.m || a.entity - b.entity)
    .slice(0, rule.most);
  for (const { entity } of near) applyPeriodic(ctx, caster, skillId, wound, index, entity, true);
}

/** `comes_back`: whom the blow at `target` finds on its way back, and with which share. Looked up before the first roll. */
export function comesBackTo(
  ctx: SimContext,
  caster: EntityId,
  skillId: string,
  target: EntityId,
): { entity: EntityId; share: number } | undefined {
  const rule = ruleOfKind(ctx, caster, skillId, 'comes_back');
  if (!rule) return undefined;
  return jumpChain(ctx, caster, target, { range_m: rule.within_m, shares: [rule.share] })[1];
}

/** `fallen_renews`: somebody fell. For whoever fought him with such a buff on, it and what it costs begin again. */
export function renewOnFall(ctx: SimContext, fallen: EntityId): void {
  const { world, clock, content } = ctx;
  for (const player of world.query(Player, ActiveEffects)) {
    if (!isAlive(world, player) || !hasFought(ctx, player, fallen)) continue;
    for (const { kind, source, skillId, key, durationMs, appliedAtMs } of effectsOf(
      world,
      player,
    )) {
      const rule =
        kind === 'buff' && source === player
          ? ruleOfKind(ctx, player, skillId, 'fallen_renews')
          : null;
      if (!rule) continue;
      const mostMs = appliedAtMs + msOf(rule.most_s);
      if (!renewEffect(ctx, player, key, Math.min(clock.nowMs + durationMs, mostMs))) continue;
      for (const effect of content.skills[skillId]?.effects ?? []) {
        if (effect.kind !== 'exposed') continue;
        const ms = Math.min(msOf(effect.duration_s), mostMs - clock.nowMs);
        setExposed(ctx, player, effect.takes, ms);
      }
    }
  }
}

// --- Lucerna

/** `stays_lit`: one strike of a mark (`landMark`, `strikeAgain`): whom it reaches. Whoever a light with the rule reached wears it until its last strike. */
export function strikeOf(ctx: SimContext, mark: EntityId, strike: typeof landMark): EntityId[] {
  const { world, clock } = ctx;
  const laid = world.get(mark, GroundMark);
  const rule =
    laid?.friends === undefined ? null : ruleOfKind(ctx, laid.source, laid.skillId, 'stays_lit');
  if (!laid || !rule) return strike(ctx, mark);
  const { source, skillId, again, landsMs } = laid;
  const lastMs = again ? clock.nowMs + again.left * again.everyMs : landsMs;
  const hit = strike(ctx, mark, rule.within_m);
  const key = effectKey(skillId, RULE_INDEX);
  for (const entity of hit) {
    const worn = effectsOf(world, entity).find((one) => one.key === key);
    if (worn && worn.expiresAtMs >= lastMs) continue;
    applyEffect(ctx, entity, timed({ skillId }, RULE_INDEX, 'buff', source, lastMs - clock.nowMs));
  }
  return hit;
}

/** `stays_lit`: the light went out before its last strike (its owner fell or left); nobody wears it any more. Called while the mark is still there. */
export function putOut(ctx: SimContext, mark: EntityId): void {
  const { source, skillId, lit = [] } = ctx.world.require(mark, GroundMark);
  const key = effectKey(skillId, RULE_INDEX);
  for (const entity of lit) {
    const isHers = effectsOf(ctx.world, entity).some(
      (one) => one.key === key && one.source === source,
    );
    if (isHers) removeEffect(ctx, entity, key, 'cleared');
  }
}

/** `swallows_first`: does this ward take the first auto-attack from everybody it reaches? */
export const doesSwallow = (
  ctx: SimContext,
  caster: EntityId,
  skillId: string,
  effect: SkillEffect,
): boolean =>
  effect.kind === 'buff' &&
  effect.area !== undefined &&
  ruleOfKind(ctx, caster, skillId, 'swallows_first') !== null;

/** `swallows_first`: an auto-attack hits `target` (`registerBlowSwallower`); true = a ward took it, once. */
export function swallowBlow(ctx: SimContext, target: EntityId): boolean {
  const { world, clock } = ctx;
  const ward = effectsOf(world, target).find(
    ({ swallows, skillId }) =>
      swallows !== undefined &&
      swallows.untilMs > clock.nowMs &&
      ruleOfKind(ctx, swallows.by, skillId, 'swallows_first') !== null,
  );
  return ward !== undefined && spendSwallow(world, target, ward.key);
}

/** `broken_staggers`: `by` took the last point of a shield of hers, on whomever it lay. */
export function staggerBreaker(ctx: SimContext, { source }: ShieldFrom, by: EntityId): void {
  const found = ruleAmong(ctx, source, 'broken_staggers');
  if (found) staggerOrdinary(ctx, by, source, found.form, found.rule.stagger_s);
}

// --- Blesk

/** `full_jumps`: with all its runes the blow goes on to more that fight already; the runes make it harder there, too, and are not counted again. */
export function boltGoesOn(
  ctx: SimContext,
  caster: EntityId,
  skillId: string,
  target: EntityId,
  { per_rune, ...blow }: Damage,
): { entity: EntityId; blow: Damage }[] {
  const rule = per_rune && ruleOfKind(ctx, caster, skillId, 'full_jumps');
  if (!rule || runesOn(ctx, caster, target, per_rune) < per_rune.max) return [];
  const factor = 1 + per_rune.share * per_rune.max;
  return jumpChain(ctx, caster, target, rule.jump)
    .slice(1)
    .map(({ entity, share }) => ({ entity, blow: shareOfBlow(blow, factor * share) }));
}

/** `next_cast_at_once`: the button was pressed; the next cast lands at once. */
export function promiseSwift(ctx: SimContext, caster: EntityId, { id: skillId }: Skill): void {
  const rule = ruleOfKind(ctx, caster, skillId, 'next_cast_at_once');
  if (!rule) return;
  const promise = timed({ skillId }, RULE_INDEX, 'buff', caster, msOf(rule.within_s));
  applyEffect(ctx, caster, { ...promise, swift: true });
}

/** `next_cast_at_once`: a cast begins; true = it lands in this very step, and the promise is used up. */
export function takeSwift(ctx: SimContext, caster: EntityId): boolean {
  const { world, clock } = ctx;
  const promise = effectsOf(world, caster).find(
    ({ swift, skillId, expiresAtMs }) =>
      swift === true &&
      expiresAtMs > clock.nowMs &&
      ruleOfKind(ctx, caster, skillId, 'next_cast_at_once') !== null,
  );
  return promise !== undefined && removeEffect(ctx, caster, promise.key, 'cleared');
}
