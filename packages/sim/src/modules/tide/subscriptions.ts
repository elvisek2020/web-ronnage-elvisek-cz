import type { EventBus, SimContext } from '../../core';
import { registerSea } from '../spatial';
import { tideNowIn } from './api';
import { endRide, stopWaiting } from './current';
import { registerPriceOfWater } from './price';
import { seaCovers } from './sea';

/**
 * P1: the price of flooded ground, P3 how the sea stands, and the one thing nobody sees in the components afterwards: a skill without a cast. Everything else the system looks
 * at itself.
 */
export function subscribeTide(bus: EventBus, ctx: SimContext): void {
  registerPriceOfWater(ctx.world);
  // P3: for the modules below this one.
  registerSea(ctx.world, { now: tideNowIn, covers: seaCovers });
  bus.on('skills.used', ({ entity }) => {
    endRide(ctx, entity);
    stopWaiting(ctx, entity);
  });
}
