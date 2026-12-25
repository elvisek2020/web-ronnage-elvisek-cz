/** People who walk (M6.5, ADR 0085): `ZoneWalkers` behind the host. Without a route in the content it does nothing. */
import { defineServerFeature } from '../../rooms/host/room-host';
import { ZoneWalkers } from './zone-walkers';

export const walkersFeature = defineServerFeature({
  id: 'walkers',
  after: ['npc', 'hazards'],
  room(ctx) {
    if (Object.keys(ctx.content.walks ?? {}).length === 0) return {};
    const walkers = new ZoneWalkers(ctx.sim, ctx);
    return {
      subscribe: () => walkers.subscribe(),
      joinState: ({ entity }) => walkers.sendJoinState(entity),
      report: () => walkers.report(),
      dispose: () => walkers.dispose(),
    };
  },
});
