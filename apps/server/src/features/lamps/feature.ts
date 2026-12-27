/** P3: which lamps of the zone burn (`zone.lamps`, module `lamps`), for everybody. A zone without lamps has nothing to say. */
import { lampsIn } from '@ronnage/sim';
import { defineServerFeature } from '../../rooms/host/room-host';

export const lampsFeature = defineServerFeature({
  id: 'lamps',
  // Last of all: nobody asks it, and everybody else keeps his place.
  after: ['tide'],
  room({ broadcast, content, sendToEntity, sim, zoneId }) {
    if (!content.zones[zoneId]?.lamps) return {};
    const now = () => ({ groups: lampsIn(sim, zoneId) });
    return {
      subscribe: () => {
        sim.bus.on('lamps.changed', () => broadcast('lamps', now()));
        sim.bus.on('quests.lamps_thanked', ({ entity, noticeKey }) =>
          sendToEntity(entity, 'system_msg', { i18nKey: noticeKey }),
        );
      },
      joinState: ({ entity }) => sendToEntity(entity, 'lamps', now()),
    };
  },
});
