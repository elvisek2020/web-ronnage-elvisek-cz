import type { EventBus, SimContext } from '../../core';
import { registerDeferrable } from './api';
import { Inventory } from './components';
import { INVENTORY_DEFERRABLE } from './deferred';
import { itemsBySlot } from './rules';

/**
 * M5.md §4.4: `presence.player_entered` → `Inventory` from `event.inventory` (empty at revision 0
 * when absent; items with slot keys that do not fit the current bag size are kept, the DB is the
 * truth) and `inventory.loaded`. `vitals` (an earlier module) already derived the geared stats
 * from the same snapshot, so nothing else changes here.
 */
export function subscribeInventory(bus: EventBus, ctx: SimContext): void {
  const { world } = ctx;
  registerDeferrable(world, INVENTORY_DEFERRABLE);
  bus.on('presence.player_entered', ({ entity, characterId, inventory }) => {
    if (!world.exists(entity)) return;
    const revision = inventory?.revision ?? 0;
    world.add(entity, Inventory, {
      characterId,
      revision,
      currency: inventory?.currency ?? 0,
      items: itemsBySlot(inventory?.items ?? []),
      ...(inventory?.buckles && { buckles: { ...inventory.buckles } }),
    });
    bus.emit('inventory.loaded', { entity, characterId, revision });
  });
}
