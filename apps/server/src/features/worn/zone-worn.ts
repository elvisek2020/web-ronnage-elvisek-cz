/**
 * What others see a character wear (`PlayerState.worn`, M6.5, ADR 0084): the item ids of its five clothes, straight from
 * the inventory of the simulation. `set_look` hides the head for everybody; it lives with the entity, nobody stores it.
 */
import { encodeWorn, type SetLookMessage, WORN_SLOTS } from '@ronnage/protocol';
import { equipSlotKey } from '@ronnage/shared';
import { type EntityId, inventoryOf } from '@ronnage/sim';
import type { RoomContext } from '../../rooms/host/room-host';

export class ZoneWorn {
  /** Entities whose player does not want the helmet or hood to be seen. */
  private readonly headHidden = new Set<EntityId>();

  constructor(private readonly room: Pick<RoomContext, 'sim' | 'state'>) {}

  subscribe(): void {
    const { bus } = this.room.sim;
    // Before the first state goes out: nobody is ever seen without the clothes they wear.
    bus.on('presence.player_entered', ({ entity }) => this.show(entity));
    // Also after a reload of the bag. Once per slot, but the bag is new already: the first one writes it all.
    bus.on('inventory.equipment_changed', ({ entity }) => this.show(entity));
  }

  setLook(entity: EntityId, { hideHead }: SetLookMessage): void {
    if (hideHead) this.headHidden.add(entity);
    else this.headHidden.delete(entity);
    this.show(entity);
  }

  left(entity: EntityId): void {
    this.headHidden.delete(entity);
  }

  private show(entity: EntityId): void {
    const player = this.room.state.players.get(String(entity));
    const items = inventoryOf(this.room.sim.world, entity)?.items;
    if (!player || !items) return;
    const slots = WORN_SLOTS.filter((slot) => slot !== 'head' || !this.headHidden.has(entity));
    const worn = encodeWorn(
      Object.fromEntries(slots.map((slot) => [slot, items[equipSlotKey(slot)]?.itemId])),
    );
    if (player.worn !== worn) player.worn = worn;
  }
}
