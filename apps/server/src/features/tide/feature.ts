/** The sea that comes and goes (P1, ADR 0095): `ZoneTide` behind the host. A zone without a tide has nothing to say. */
import { defineServerFeature } from '../../rooms/host/room-host';
import { ZoneTide } from './zone-tide';

export const tideFeature = defineServerFeature({
  id: 'tide',
  // `worn` keeps its place in the chain; `tide` comes last.
  after: ['walkers', 'worn'],
  room(ctx) {
    if (!ctx.content.zones[ctx.zoneId]?.tide) return {};
    const tide = new ZoneTide(ctx);
    return {
      subscribe: () => tide.subscribe(),
      joinState: ({ entity }) => tide.sendJoinState(entity),
    };
  },
});
