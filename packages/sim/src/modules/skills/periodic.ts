/** @internal The numbers a skill takes from the fighters, and effects that last (M7.md §6.1.3): shared by `execute.ts` and the rules of P6 (`deeper.ts`). */
import type { SkillEffect } from '@ronnage/content-schema';
import { periodicAmount } from '@ronnage/shared';
import type { EntityId, SimContext } from '../../core';
import { applyEffect, type EffectSpec } from '../effects';
import { effectiveCombatStats, markInCombat } from '../vitals';
import { msOf } from './math';

/** Attacker / defender numbers of the skill formulas from the effective combat stats. */
export function fighterOf(ctx: SimContext, entity: EntityId) {
  const stats = effectiveCombatStats(ctx, entity);
  return {
    patk: stats?.patk ?? 0,
    pdef: stats?.pdef ?? 0,
    matk: stats?.matk ?? 0,
    mdef: stats?.mdef ?? 0,
    ...(stats?.critChance === undefined ? {} : { critChance: stats.critChance }),
  };
}

/** A timed effect that changes no number and does not tick. */
export const timed = (
  { skillId }: { skillId: string },
  index: number,
  kind: 'buff' | 'debuff',
  source: EntityId | null,
  durationMs: number,
): EffectSpec => ({
  skillId,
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

/** Puts damage or healing over time on somebody, counted from the fighters as they are now. `passes` (P6): its death is told on. */
export function applyPeriodic(
  ctx: SimContext,
  caster: EntityId,
  skillId: string,
  effect: Extract<SkillEffect, { kind: 'dot' | 'hot' }>,
  index: number,
  recipient: EntityId,
  passes: boolean,
): void {
  const perTick = periodicAmount(
    effect.kind,
    fighterOf(ctx, caster),
    fighterOf(ctx, recipient),
    effect,
    { combat: ctx.content.balance.combat },
  );
  const intervalMs = msOf(effect.interval_s);
  applyEffect(ctx, recipient, {
    skillId,
    index,
    kind: effect.kind,
    source: caster,
    durationMs: effect.ticks * intervalMs,
    modifiers: [],
    root: false,
    perTick,
    ticks: effect.ticks,
    intervalMs,
    ...(effect.kind === 'dot' && effect.on_end ? { tells: true as const } : {}),
    ...(passes ? { passes: true as const } : {}),
  });
  if (effect.kind === 'dot') {
    markInCombat(ctx, caster, recipient);
    markInCombat(ctx, recipient, caster);
  }
}
