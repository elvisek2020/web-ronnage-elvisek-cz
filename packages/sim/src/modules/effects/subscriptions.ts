import type { EventBus, SimContext } from '../../core';
import { registerFightSource } from '../vitals';
import { clearEffects, effectsOf, tellDown } from './api';

/**
 * M7.md §6.2: `vitals.died` clears every effect of the dead entity (`died`; also resets the
 * factors; a root is not lifted because death already replaced `Immobile.by` with `vitals`).
 *
 * Running poison keeps its bearer in the fight (`isFightOver` of `vitals`), or the character could sit down between two ticks.
 */
export function subscribeEffects(bus: EventBus, ctx: SimContext): void {
  registerFightSource(ctx.world, (world, entity) =>
    effectsOf(world, entity).some((effect) => effect.kind === 'dot'),
  );
  bus.on('vitals.died', ({ entity }) => {
    tellDown(ctx, entity, 'died');
    clearEffects(ctx, entity, 'died');
  });
}
