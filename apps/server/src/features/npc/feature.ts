/** People, dialogue and shops (M6, ADR 0049 and 0050): `ZoneNpc` behind the host. */
import { NPC_COMMANDS, SHOP_COMMANDS } from '@ronnage/sim';
import { defineServerFeature } from '../../rooms/host/room-host';
import { ZoneNpc } from '../../rooms/zone-npc';

export const npcFeature = defineServerFeature({
  id: 'npc',
  // `shop_buyback_list` follows the `inventory_delta` of its trade.
  after: ['inventory', 'world'],
  commands: {
    npc_interact: NPC_COMMANDS.interact,
    npc_choose: NPC_COMMANDS.choose,
    npc_close: NPC_COMMANDS.close,
    shop_buy: SHOP_COMMANDS.buy,
    shop_sell: SHOP_COMMANDS.sell,
    shop_buyback: SHOP_COMMANDS.buyback,
  },
  room(ctx) {
    const { content, sim, metrics, log } = ctx;
    const npc = new ZoneNpc({ content, sim, metrics, log }, ctx);
    return {
      subscribe: () => npc.subscribe(),
      release: {
        // Also on a reconnection: the client closed its windows on `self`.
        on: ['takeover', 'reconnect', 'linger', 'drain'],
        run: ({ entity }) => npc.cancel(entity),
      },
      report: (report) => npc.handleTickReport(report),
    };
  },
});
