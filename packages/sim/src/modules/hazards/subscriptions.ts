import type { EventBus, SimContext } from '../../core';
import { shelter } from './api';

/** Whoever appears somewhere without walking there gets its shelter: entering, respawn, travel, staff jumps. */
export function subscribeHazards(bus: EventBus, ctx: SimContext): void {
  const arrived = ({ entity }: { entity: number }) => shelter(ctx, entity, false);
  bus.on('presence.player_entered', arrived);
  bus.on('vitals.respawned', arrived);
  bus.on('movement.teleported', arrived);
  bus.on('gm.teleported', arrived);
}
