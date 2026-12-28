/** @internal R3 (docs/milestones/R3.md §4.1): what happened a moment ago and makes a blow of a branch harder. */
import type { Skill } from '@ronnage/content-schema';
import type { EntityId, SimContext, World } from '../../core';
import { ruleOfKind } from '../branches';
import { effectsOf } from '../effects';
import { SkillMemory } from './components';
import { damageWith } from './kit';
import { msOf } from './math';

export const memoryOf = (world: World, entity: EntityId): SkillMemory =>
  world.get(entity, SkillMemory) ?? { absorbed: [], runes: null };

export function store(world: World, entity: EntityId, memory: SkillMemory): void {
  const isEmpty = memory.absorbed.length === 0 && memory.runes === null && !memory.held;
  if (isEmpty) world.remove(entity, SkillMemory);
  else world.add(entity, SkillMemory, memory);
}

/** The shield of `entity` took `points`; remembered by whoever can give it back (`per_absorbed`). */
export function rememberAbsorbed(ctx: SimContext, entity: EntityId, points: number): void {
  const { world, clock } = ctx;
  const rule = damageWith(ctx, entity, 'per_absorbed');
  if (!rule) return;
  const memory = memoryOf(world, entity);
  const now = clock.nowMs;
  const recent = memory.absorbed.filter(({ atMs }) => now - atMs <= msOf(rule.within_s));
  store(world, entity, { ...memory, absorbed: [...recent, { atMs: now, points }] });
}

/** What the caster gives back with this blow; from then on it is used up. */
export function takeAbsorbed(
  { world, clock }: SimContext,
  caster: EntityId,
  { within_s, cap }: { within_s: number; cap: number },
): number {
  const memory = memoryOf(world, caster);
  store(world, caster, { ...memory, absorbed: [] });
  const recent = memory.absorbed.filter(({ atMs }) => clock.nowMs - atMs <= msOf(within_s));
  return Math.min(
    cap,
    recent.reduce((sum, { points }) => sum + points, 0),
  );
}

/** P6 (`one_rune_is_enough`): one rune counts as all of them while the own buff of that button lasts. */
const isOneEnough = (
  ctx: Pick<SimContext, 'world' | 'clock' | 'content'>,
  caster: EntityId,
): boolean =>
  effectsOf(ctx.world, caster).some(
    ({ kind, source, skillId, expiresAtMs }) =>
      kind === 'buff' &&
      source === caster &&
      expiresAtMs > ctx.clock.nowMs &&
      ruleOfKind(ctx, caster, skillId, 'one_rune_is_enough') !== null,
  );

/** How many other skills of the caster hit `target` by magic lately, at most `max`. */
export function runesOn(
  ctx: Pick<SimContext, 'world' | 'clock' | 'content'>,
  caster: EntityId,
  target: EntityId,
  { within_s, max }: { within_s: number; max: number },
): number {
  const { world, clock } = ctx;
  const { runes } = memoryOf(world, caster);
  if (runes?.target !== target) return 0;
  const recent = Object.values(runes.atMs).filter((atMs) => clock.nowMs - atMs <= msOf(within_s));
  if (recent.length > 0 && isOneEnough(ctx, caster)) return max;
  return Math.min(max, recent.length);
}

const countsRunes = ({ effects }: Skill): boolean =>
  effects.some((effect) => effect.kind === 'damage' && effect.per_rune !== undefined);

/**
 * `skill` hit `target` by magic. The one that counts the runes uses them up. A blow at somebody else begins to count anew (`isAimed`); a mark
 * does not, it hits whoever stands there, nor do the jumps of a chain to the enemies behind the one it was thrown at. The jumps of the one that
 * counts them (P6) leave them alone.
 */
export function rememberRune(
  ctx: SimContext,
  caster: EntityId,
  target: EntityId,
  skill: Skill,
  isAimed: boolean,
): void {
  const { world, clock } = ctx;
  if (!damageWith(ctx, caster, 'per_rune')) return;
  const memory = memoryOf(world, caster);
  if (countsRunes(skill)) {
    if (isAimed) store(world, caster, { ...memory, runes: null });
    return;
  }
  const isSame = memory.runes?.target === target;
  if (!isSame && !isAimed) return;
  const atMs = { ...(isSame ? memory.runes?.atMs : {}), [skill.id]: clock.nowMs };
  store(world, caster, { ...memory, runes: { target, atMs } });
}
