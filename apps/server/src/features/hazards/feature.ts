/** Ground that hurts (M4.18, ADR 0070): `ZoneHazards` behind the host. */
import { defineServerFeature } from '../../rooms/host/room-host';
import { ZoneHazards } from '../../rooms/zone-hazards';

export const hazardsFeature = defineServerFeature({
  id: 'hazards',
  after: ['quests'],
  room(ctx) {
    const hazards = new ZoneHazards(ctx.sim, ctx);
    return {
      subscribe: () => hazards.subscribe(),
      joinState: ({ entity }) => hazards.sendJoinState(entity),
      release: {
        // Nobody is there to walk away. The shelter is queued before anything the others end.
        on: ['drop', 'linger'],
        order: -1,
        run: ({ entity }) => hazards.away(entity),
      },
    };
  },
});
