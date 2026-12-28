/**
 * H1 (docs/modules/client-indoors.md): in a room of the map it does not rain, lamps burn by day, no name shows through a wall and the music steps back. What
 * the picture does about it is done where the picture is made (`render/atmosphere/indoors.ts`); here the sound hears of a door, and so
 * does whoever asks (`INDOORS`).
 */
import { defineClientFeature } from '../../host/context';
import { Signal } from '../../host/signal';
import { indoorRoom } from '../../render/atmosphere/indoors';
import { INDOORS } from './public';

export const indoorsFeature = defineClientFeature({
  // Asks nobody.
  id: 'indoors',
  create({ audio, me, provide }) {
    const doors = new Signal<[string | null]>();
    let room: string | null = null;
    provide(INDOORS, { room: () => room, watch: doors.on });
    const enter = (now: string | null) => {
      if (now === room) return;
      const door = (now === null) !== (room === null);
      room = now;
      // From one room to the next is no door to the sound.
      if (door) audio.setIndoors(now !== null);
      doors.emit(now);
    };
    return {
      frame: () => enter(me.id === null ? null : indoorRoom()),
      dispose: () => enter(null),
    };
  },
});
