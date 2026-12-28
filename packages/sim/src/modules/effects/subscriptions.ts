import type { EntityId, EventBus, SimContext } from '../../core';
import { Player } from '../presence';
import { registerFightSource } from '../vitals';
import { clearEffects, effectsOf, removeEffect, tellDown, tellFallen } from './api';
import { ActiveEffects } from './components';

/**
 * M7.md §6.2: `vitals.died` clears every effect of the dead entity (`died`; also resets the
 * factors; a root is not lifted because death already replaced `Immobile.by` with `vitals`).
 *
 * A wound a player laid ends with the player (`cleared`): it would hold a character that woke in town in the fight, and bring a
 * creature back to somebody who is far away.
 *
 * Running poison keeps its bearer in the fight (`isFightOver` of `vitals`), or the character could sit down between two ticks.
 */
export function subscribeEffects(bus: EventBus, ctx: SimContext): void {
  registerFightSource(ctx.world, (world, entity) =>
    effectsOf(world, entity).some((effect) => effect.kind === 'dot'),
  );
  const endWoundsOf = (player: EntityId): void => {
    const { world } = ctx;
    for (const bearer of world.query(ActiveEffects)) {
      for (const { key, kind, source } of effectsOf(world, bearer)) {
        if (kind === 'dot' && source === player) removeEffect(ctx, bearer, key, 'cleared');
      }
    }
  };
  bus.on('vitals.died', ({ entity }) => {
    tellDown(ctx, entity, 'died');
    tellFallen(ctx, entity);
    clearEffects(ctx, entity, 'died');
    if (ctx.world.has(entity, Player)) endWoundsOf(entity);
  });
}
