/** Loot, inventory and equipment (M5, ADR 0027): `ZoneInventory` behind the host. */
import { INVENTORY_COMMANDS, LOOT_COMMANDS } from '@ronnage/sim';
import { defineServerFeature } from '../../rooms/host/room-host';
import { GUEST_DOOR, INVENTORY, INVENTORY_STORE, STORES } from '../../rooms/host/tokens';
import { type InventoryOwner, ZoneInventory } from '../../rooms/zone-inventory';

export const inventoryFeature = defineServerFeature({
  id: 'inventory',
  stores: [INVENTORY_STORE, GUEST_DOOR],
  commands: {
    loot_pickup: LOOT_COMMANDS.pickup,
    loot_pickup_nearest: LOOT_COMMANDS.pickupNearest,
    set_auto_loot: LOOT_COMMANDS.setAuto,
    item_equip: INVENTORY_COMMANDS.equip,
    item_unequip: INVENTORY_COMMANDS.unequip,
    item_move: INVENTORY_COMMANDS.move,
    item_destroy: INVENTORY_COMMANDS.destroy,
    item_use: INVENTORY_COMMANDS.use,
  },
  room(ctx) {
    const { zoneId, content, metrics, log, sim, state, now } = ctx;
    const stores = ctx.use(STORES);
    const repository = stores.get(INVENTORY_STORE);
    const guests = stores.find(GUEST_DOOR); // G1
    const inventory = new ZoneInventory(
      { zoneId, content, repository, metrics, log, sim, state, now },
      {
        ownerOf(entity): InventoryOwner | undefined {
          const owner = ctx.ownerOf(entity);
          return owner && { client: owner.client, record: { id: owner.characterId } };
        },
        isBotCharacter: ctx.isBotCharacter,
        accountOf: (entity) => ctx.ownerOf(entity)?.accountId,
        isGuest: (accountId) => guests?.isGuest(accountId) ?? false,
      },
    );
    ctx.provide(INVENTORY, inventory);
    return {
      subscribe: () => inventory.subscribe(),
      // A fresh spawn gets its `inventory` from the adapter's own `presence.player_entered`.
      joinState({ client, characterId, entity }, cause) {
        if (cause !== 'spawn') inventory.sendFull({ client, record: { id: characterId } }, entity);
      },
      report: (report) => inventory.handleTickReport(report),
      afterStep: () => inventory.afterStep(),
      autosave: () => inventory.autosave(),
      // A shutdown also drains before its last step (ZoneRoom.onDispose): only a step applies commits.
      settle: () => inventory.drain(),
      dispose: () => inventory.dispose(),
    };
  },
});
