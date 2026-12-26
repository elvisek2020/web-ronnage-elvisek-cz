/**
 * Attacks announced on the ground (R2.1, ADR 0088), whom a casting creature fights, the shield and a blink (R2.2): `ZoneMarks`,
 * `ZoneAims`, `ZoneShield` and `ZoneBlinks` behind the host.
 */
import { defineServerFeature } from '../../rooms/host/room-host';
import { ZoneAims } from './zone-aims';
import { ZoneBlinks } from './zone-blinks';
import { ZoneMarks } from './zone-marks';
import { ZoneShield } from './zone-shield';

export const fightsFeature = defineServerFeature({
  id: 'fights',
  after: ['inventory', 'hazards'],
  room(ctx) {
    const marks = new ZoneMarks(ctx);
    const aims = new ZoneAims(ctx);
    const shield = new ZoneShield(ctx);
    const blinks = new ZoneBlinks(ctx);
    return {
      subscribe: () => {
        marks.subscribe();
        aims.subscribe();
        shield.subscribe();
        blinks.subscribe();
      },
      joinState: ({ entity }) => {
        marks.sendJoinState(entity);
        shield.sendJoinState(entity);
      },
      ownerState: ({ entity }) => shield.sendDue(entity),
      left: (_characterId, entity) => shield.left(entity),
      afterStep: () => aims.afterStep(),
    };
  },
});
