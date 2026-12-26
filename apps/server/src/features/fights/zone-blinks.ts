/**
 * A character that is suddenly somewhere else by its own skill (R2.2, docs/milestones/R2.md §11.3), server side: `blinked` to
 * everybody who sees it, its owner too, before the state of the same step says the new place.
 */
import type { BlinkedMessage } from '@ronnage/protocol';
import { AoiObserver, type SimEvents, visibleTo } from '@ronnage/sim';
import type { RoomSurface } from '../../rooms/host/room-host';
import { round } from './zone-marks';

type Place = { x: number; z: number };
const placeOf = ({ x, z }: Place): Place => ({ x: round(x), z: round(z) });

export class ZoneBlinks {
  constructor(private readonly room: Pick<RoomSurface, 'sim' | 'sendToEntity'>) {}

  subscribe(): void {
    this.room.sim.bus.on('skills.blinked', (event) => this.tell(event));
  }

  /** Whoever sees it only from now on gets its state with the new place and needs no word. */
  private tell({ entity, skillId, from, to }: SimEvents['skills.blinked']): void {
    const { world } = this.room.sim;
    const message: BlinkedMessage = { entity, skillId, from: placeOf(from), to: placeOf(to) };
    for (const observer of world.query(AoiObserver)) {
      if (observer !== entity && !visibleTo(world, observer).includes(entity)) continue;
      this.room.sendToEntity(observer, 'blinked', message);
    }
  }
}
