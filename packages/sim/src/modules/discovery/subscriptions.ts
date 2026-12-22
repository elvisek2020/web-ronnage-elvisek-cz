import type { EventBus, SimContext } from '../../core';
import { Discoveries, DiscoveryEntered } from './components';

/**
 * M6.2: `presence.player_entered` adds an empty `Discoveries` to the new player entity (the room
 * then queues `discovery.restore`, which runs at the start of the next tick) and remembers the
 * tick, so the scan skips the entity in its spawn tick. Nothing else: discoveries are never
 * removed.
 */
export function subscribeDiscovery(bus: EventBus, ctx: SimContext): void {
  const { world } = ctx;
  bus.on('presence.player_entered', ({ entity }) => {
    if (!world.exists(entity)) return;
    if (!world.has(entity, Discoveries)) {
      world.add(entity, Discoveries, { waystones: [], landmarks: [] });
    }
    world.add(entity, DiscoveryEntered, { tick: ctx.clock.tick });
  });
}
