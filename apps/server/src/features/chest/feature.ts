/** Chests of the keepers (M6.5, ADR 0083): `ZoneChest` behind the host. */
import { CHEST_COMMANDS } from '@ronnage/sim';
import { defineServerFeature } from '../../rooms/host/room-host';
import { INVENTORY, INVENTORY_STORE, STORES } from '../../rooms/host/tokens';
import { ZoneChest } from './zone-chest';

export const chestFeature = defineServerFeature({
  id: 'chest',
  // The end of a talk comes first (`npc` releases it, the window goes with it). New features stand behind hazards: the order of
  // the old ones stays one chain.
  after: ['inventory', 'npc', 'hazards'],
  stores: [INVENTORY_STORE],
  commands: {
    chest_put: CHEST_COMMANDS.put,
    chest_take: CHEST_COMMANDS.take,
    chest_move: CHEST_COMMANDS.move,
    chest_sort: CHEST_COMMANDS.sort,
  },
  room(ctx) {
    const chest = new ZoneChest({
      ...ctx,
      inventory: ctx.use(INVENTORY),
      repository: ctx.use(STORES).get(INVENTORY_STORE),
    });
    return {
      subscribe: () => chest.subscribe(),
      report: () => chest.flush(),
    };
  },
});
