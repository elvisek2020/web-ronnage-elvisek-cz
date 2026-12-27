/** The seven buckles of Radim (V3, ADR 0097): `ZoneBuckles` behind the host. */
import { BUCKLES_COMMANDS } from '@ronnage/sim';
import { defineServerFeature } from '../../rooms/host/room-host';
import { ZoneBuckles } from './zone-buckles';

export const bucklesFeature = defineServerFeature({
  id: 'buckles',
  // Behind hazards like every newer feature: the order of the old ones stays one chain.
  after: ['inventory', 'npc', 'hazards'],
  commands: { buckle_temper: BUCKLES_COMMANDS.temper },
  room(ctx) {
    const buckles = new ZoneBuckles(ctx);
    return {
      subscribe: () => buckles.subscribe(),
      joinState: (member) => buckles.sendJoinState(member),
      report: () => buckles.flush(),
    };
  },
});
