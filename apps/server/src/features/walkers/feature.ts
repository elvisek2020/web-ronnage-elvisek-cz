/**
 * People who walk (M6.5, ADR 0085): `ZoneWalkers` behind the host. Without a route in the content it does nothing. Its messages carry
 * the time of the world, which the sea asks as well. P1: WORLD_CLOCK_OFFSET_S moves that time, here and nowhere else.
 */
import { defineServerFeature } from '../../rooms/host/room-host';
import { WORLD_CLOCK_SETTINGS } from '../../rooms/host/tokens';
import { ZoneWalkers } from './zone-walkers';

export const walkersFeature = defineServerFeature({
  id: 'walkers',
  after: ['npc', 'hazards'],
  room(ctx) {
    const { content, now, sim } = ctx;
    if (Object.keys(content.walks ?? {}).length === 0) return {};
    const { offsetMs } = ctx.use(WORLD_CLOCK_SETTINGS);
    const walkers = new ZoneWalkers(sim, { ...ctx, now: () => now() + offsetMs });
    return {
      subscribe: () => walkers.subscribe(),
      joinState: ({ entity }) => walkers.sendJoinState(entity),
      report: () => walkers.report(),
      dispose: () => walkers.dispose(),
    };
  },
});
