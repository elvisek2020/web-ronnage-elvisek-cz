import { profiled, type EntityId, type SimContext, type SystemDef } from '../../core';
import { applyDamage, applyHeal, exposedDamage, Health, isAlive, soakOf } from '../vitals';
import { effectsOf, reapplyEffects, storeEffects } from './api';
import { ActiveEffects } from './components';
import { EFFECTS_SECTION, type ActiveEffect } from './types';

const isPeriodic = (effect: ActiveEffect): boolean =>
  effect.kind === 'dot' || effect.kind === 'hot';

/**
 * Runs the due ticks of one dot/hot (by key). The bookkeeping (`ticksLeft`, `nextTickMs`) is
 * written BEFORE the damage/heal, so a re-entrant change of the list (death clears it) is never
 * overwritten. Stops when the bearer died or the effect is gone.
 */
function runTicks(ctx: SimContext, entity: EntityId, key: string): void {
  const { world, bus, clock } = ctx;
  const now = clock.nowMs;
  for (;;) {
    if (!isAlive(world, entity)) return;
    const list = effectsOf(world, entity);
    const index = list.findIndex((e) => e.key === key);
    const effect = list[index];
    if (!effect || effect.ticksLeft <= 0 || effect.nextTickMs > now) return;
    const updated: ActiveEffect = {
      ...effect,
      ticksLeft: effect.ticksLeft - 1,
      nextTickMs: effect.nextTickMs + effect.intervalMs,
    };
    storeEffects(
      world,
      entity,
      list.map((e, i) => (i === index ? updated : e)),
    );
    const source = effect.source !== null && world.exists(effect.source) ? effect.source : null;
    if (effect.kind === 'dot') {
      const hp = world.get(entity, Health)?.hp ?? 0;
      const amount = exposedDamage(ctx, entity, effect.perTick);
      const absorbed = soakOf(ctx, entity, amount);
      const lost = amount - absorbed;
      bus.emit('effects.ticked', {
        entity,
        source,
        skillId: effect.skillId,
        key,
        kind: 'dot',
        amount: lost,
        killed: lost > 0 && lost >= hp,
        ...(absorbed > 0 ? { absorbed } : {}),
      });
      applyDamage(ctx, entity, amount, source);
    } else {
      const restored = applyHeal(ctx, entity, effect.perTick, source);
      if (restored > 0) {
        bus.emit('effects.ticked', {
          entity,
          source,
          skillId: effect.skillId,
          key,
          kind: 'hot',
          amount: restored,
          killed: false,
        });
      }
    }
  }
}

/** Ticks and expiry of one entity (M7.md §6.2). */
function updateEntity(ctx: SimContext, entity: EntityId): void {
  const { world, bus, clock } = ctx;
  const now = clock.nowMs;
  for (const effect of effectsOf(world, entity)) {
    if (isPeriodic(effect)) runTicks(ctx, entity, effect.key);
  }
  // The bearer may have died (its effects are cleared) or the list changed re-entrantly.
  const list = effectsOf(world, entity);
  const expired = list.filter((e) => e.expiresAtMs <= now || (isPeriodic(e) && e.ticksLeft <= 0));
  if (expired.length === 0) return;
  storeEffects(
    world,
    entity,
    list.filter((e) => !expired.includes(e)),
  );
  for (const effect of expired) {
    bus.emit('effects.removed', {
      entity,
      skillId: effect.skillId,
      key: effect.key,
      kind: effect.kind,
      reason: 'expired',
    });
  }
  reapplyEffects(ctx, entity);
}

/**
 * `effects.update` (update, order 20 = after `combat.update` (10) and `skills.cast` (15)): for
 * every entity with ActiveEffects (ascending id), runs due dot/hot ticks in list order (dot:
 * `effects.ticked` then `vitals.applyDamage` with the source as attacker, null when it no longer
 * exists; hot: `vitals.applyHeal` then `effects.ticked` when HP was restored), then removes
 * expired effects (`expiresAtMs <= now`, or a dot/hot without ticks left; `expired`) and
 * re-applies the composed modifiers once when anything was removed. Rules: M7.md §6.2.
 */
export const effectsSystem: SystemDef = {
  id: 'effects.update',
  phase: 'update',
  order: 20,
  run(ctx) {
    profiled(ctx, EFFECTS_SECTION, () => {
      for (const entity of ctx.world.query(ActiveEffects)) {
        if (ctx.world.exists(entity)) updateEntity(ctx, entity);
      }
    });
  },
};
