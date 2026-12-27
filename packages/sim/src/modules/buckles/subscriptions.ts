import type { EventBus, SimContext } from '../../core';
import { registerDeferrable } from '../inventory';
import { temperCommand } from './commands';
import { BUCKLES_ERRORS } from './types';

/**
 * A step that failed changed nothing here. After a `db_error` nobody knows whether the database has it: the room reads bag, money and buckles again as one
 * state (rooms/zone-inventory.ts), and what it finds arrives as `inventory.buckles_changed`.
 */
export function subscribeBuckles(bus: EventBus, { world }: SimContext): void {
  registerDeferrable(world, [temperCommand]);
  bus.on('inventory.mutation_failed', ({ mutation: { buckle, entity } }) => {
    if (!buckle || !world.exists(entity)) return;
    bus.emit('buckles.rejected', { entity, slot: buckle.slot, reason: BUCKLES_ERRORS.failed });
  });
}
