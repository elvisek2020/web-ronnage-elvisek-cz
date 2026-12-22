import type { EventBus, SimContext } from '../../core';
import { clearEffects } from './api';

/**
 * M7.md §6.2: `vitals.died` clears every effect of the dead entity (`died`; also resets the
 * factors; a root is not lifted because death already replaced `Immobile.by` with `vitals`).
 */
export function subscribeEffects(bus: EventBus, ctx: SimContext): void {
  bus.on('vitals.died', ({ entity }) => {
    clearEffects(ctx, entity, 'died');
  });
}
