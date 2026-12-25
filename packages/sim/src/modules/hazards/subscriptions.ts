import type { EventBus, SimContext } from '../../core';
import { shelter, shelterFights } from './api';

/** Whoever appears somewhere without walking there gets its shelter: entering, respawn, travel, staff jumps. */
export function subscribeHazards(bus: EventBus, ctx: SimContext): void {
  const arrived = ({ entity }: { entity: number }) => shelter(ctx, entity, false);
  bus.on('presence.player_entered', arrived);
  bus.on('vitals.respawned', arrived);
  bus.on('movement.teleported', arrived);
  bus.on('gm.teleported', arrived);
  bus.on('combat.attack_resolved', ({ src }) => shelterFights(ctx.world, src));
  bus.on('skills.used', ({ entity }) => shelterFights(ctx.world, entity));
}
