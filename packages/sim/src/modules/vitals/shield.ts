/**
 * R2.1 (docs/milestones/R2.md §3): a shield lies over the health for a while. `applyDamage` takes every blow from it first,
 * also burns and marks; whoever reports a blow before `applyDamage` splits it with `soakOf`.
 */
import type { EntityId, SimContext, SystemDef } from '../../core';
import { Dead, Shield, type ShieldFrom, type ShieldHold } from './components';

type ShieldContext = Pick<SimContext, 'world' | 'clock'>;

/** What is left of the shield of `entity` now; zeros without one. */
export function shieldOf(
  { world, clock }: ShieldContext,
  entity: EntityId,
): { shield: number; remainingMs: number } {
  const shield = world.exists(entity) ? world.get(entity, Shield) : undefined;
  if (!shield) return { shield: 0, remainingMs: 0 };
  return { shield: shield.points, remainingMs: Math.max(0, shield.untilMs - clock.nowMs) };
}

/** The part of a blow of `amount` the shield would take. */
export function soakOf(ctx: ShieldContext, entity: EntityId, amount: number): number {
  return Math.min(Math.max(0, amount), shieldOf(ctx, entity).shield);
}

/** R3: what happens to whoever strikes a whole mark into the shield of `entity` now; undefined = nothing. */
export const shieldHoldOf = (ctx: ShieldContext, entity: EntityId): ShieldHold | undefined =>
  shieldOf(ctx, entity).shield > 0 ? ctx.world.get(entity, Shield)?.holds : undefined;

/** What a shield may say beside its points. */
export interface ShieldMarks {
  holds?: ShieldHold | undefined;
  from?: ShieldFrom | undefined;
}

function store(
  ctx: SimContext,
  entity: EntityId,
  points: number,
  untilMs: number,
  { holds, from }: ShieldMarks = {},
): void {
  if (points > 0)
    ctx.world.add(entity, Shield, {
      ...{ points, untilMs },
      ...(holds === undefined ? {} : { holds }),
      ...(from === undefined ? {} : { from }),
    });
  else ctx.world.remove(entity, Shield);
  ctx.bus.emit('vitals.shield_changed', { entity });
}

/** Puts a shield on a living entity. A weaker one never replaces what is left of a stronger one (false, nothing changes). */
export function setShield(
  ctx: SimContext,
  entity: EntityId,
  points: number,
  durationMs: number,
  marks?: ShieldMarks,
): boolean {
  const { world, clock } = ctx;
  if (!world.exists(entity) || world.has(entity, Dead)) return false;
  if (!(points > 0 && durationMs > 0) || points < shieldOf(ctx, entity).shield) return false;
  store(ctx, entity, points, clock.nowMs + durationMs, marks);
  return true;
}

/** @internal Takes a blow of `amount` from the shield: what it took, from whose shield (when it says so) and whether that was the last of it. */
export function spendShield(
  ctx: SimContext,
  entity: EntityId,
  amount: number,
): { absorbed: number; from?: ShieldFrom | undefined; isBroken: boolean } {
  const absorbed = soakOf(ctx, entity, amount);
  if (absorbed <= 0) return { absorbed, isBroken: false };
  const { points, untilMs, ...marks } = ctx.world.require(entity, Shield);
  store(ctx, entity, points - absorbed, untilMs, marks);
  return { absorbed, from: marks.from, isBroken: absorbed === points };
}

/** `vitals.shield` (post_update, order -11): shields whose time is over are gone. */
export const shieldSystem: SystemDef = {
  id: 'vitals.shield',
  phase: 'post_update',
  order: -11,
  run(ctx) {
    for (const entity of ctx.world.query(Shield)) {
      if (ctx.clock.nowMs >= ctx.world.require(entity, Shield).untilMs) store(ctx, entity, 0, 0);
    }
  },
};
