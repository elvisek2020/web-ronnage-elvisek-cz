/**
 * The shield of a character (R2.1, docs/milestones/R2.md §5), server side: `shield_state` to its owner once in every step it
 * changed in, and after every `self` while there is one.
 */
import { type EntityId, Player, shieldOf } from '@ronnage/sim';
import type { RoomSurface } from '../../rooms/host/room-host';

export class ZoneShield {
  private readonly due = new Set<EntityId>();

  constructor(private readonly room: Pick<RoomSurface, 'sim' | 'sendToEntity'>) {}

  subscribe(): void {
    const { bus, world } = this.room.sim;
    bus.on('vitals.shield_changed', ({ entity }) => {
      if (world.has(entity, Player)) this.due.add(entity);
    });
  }

  sendJoinState(entity: EntityId): void {
    if (shieldOf(this.room.sim, entity).shield > 0) this.send(entity);
  }

  /** What changed while nobody was connected waits here. */
  sendDue(entity: EntityId): void {
    if (this.due.has(entity)) this.send(entity);
  }

  left(entity: EntityId): void {
    this.due.delete(entity);
  }

  private send(entity: EntityId): void {
    this.due.delete(entity);
    this.room.sendToEntity(entity, 'shield_state', shieldOf(this.room.sim, entity));
  }
}
