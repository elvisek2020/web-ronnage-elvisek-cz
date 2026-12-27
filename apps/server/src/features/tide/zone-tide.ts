/**
 * What the module `tide` knows goes to its owner (`tide_carry`) and into the state everybody sees (`PlayerState.ride`). When the water comes nobody is
 * told: the client asks the same clock (docs/modules/tide.md).
 */
import { type EntityId, isRiding, tideCarryOf } from '@ronnage/sim';
import type { RoomSurface } from '../../rooms/host/room-host';

export type ZoneTideRoom = Pick<RoomSurface, 'sim' | 'state' | 'sendToEntity'>;

export class ZoneTide {
  constructor(private readonly room: ZoneTideRoom) {}

  subscribe(): void {
    const { sendToEntity, sim } = this.room;
    sim.bus.on('tide.carry_changed', ({ carry, entity }) => {
      sendToEntity(entity, 'tide_carry', { carry });
    });
    sim.bus.on('tide.ride_changed', ({ entity }) => this.show(entity));
  }

  /** After every `self`: silence = nothing takes the character. */
  sendJoinState(entity: EntityId): void {
    const carry = tideCarryOf(this.room.sim, entity);
    if (carry) this.room.sendToEntity(entity, 'tide_carry', { carry });
  }

  private show(entity: EntityId): void {
    const player = this.room.state.players.get(String(entity));
    if (player) player.ride = isRiding(this.room.sim.world, entity);
  }
}
