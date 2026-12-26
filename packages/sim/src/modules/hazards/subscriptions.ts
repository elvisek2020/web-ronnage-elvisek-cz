import type { EventBus, SimContext } from '../../core';
import { shelter, shelterFights } from './api';

/**
 * Whoever appears somewhere without walking there gets its shelter: entering, respawn, travel, staff jumps. R2.2: not a `blink`
 * of its own, that would be a way over embers and out of the next mark.
 */
export function subscribeHazards(bus: EventBus, ctx: SimContext): void {
  const arrived = ({ entity }: { entity: number }) => shelter(ctx, entity, false);
  bus.on('presence.player_entered', arrived);
  bus.on('vitals.respawned', arrived);
  bus.on('movement.teleported', ({ entity, reason }) => {
    if (reason !== 'blink') shelter(ctx, entity, false);
  });
  bus.on('gm.teleported', arrived);
  bus.on('combat.attack_resolved', ({ src }) => shelterFights(ctx.world, src));
  bus.on('skills.used', ({ entity }) => shelterFights(ctx.world, entity));
}
