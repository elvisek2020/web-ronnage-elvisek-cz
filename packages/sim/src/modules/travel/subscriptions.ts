import type { EntityId, EventBus, SimContext } from '../../core';
import { hasDiscoveredWaystone } from '../discovery';
import { teleport } from '../movement';
import { LastDeath } from './components';
import { distance, interruptChannel, zoneOf } from './helpers';

/**
 * M6.2 (M6.2.md §6.4–§6.5). Interrupts of a running channel (synchronous, same tick; ignored for
 * entities without `TravelChannel`):
 * - own `movement.started`, `movement.steer_intent`, `movement.stop_requested` → `moved`
 * - own `combat.auto_attack_started`, `skills.approach_started`, `skills.cast_started`, `skills.used` → `action`
 * - `vitals.damaged` on it, or a swing at it (`combat.attack_resolved` with dst = it, also a miss)
 *   → `attacked`; additionally (like `rest`) a skill aimed at it (`skills.hit` with dst = it, also
 *   a miss) and a hostile `debuff` / `dot` applied by another entity → `attacked`
 * - `vitals.died` → `died`; `rest.sit_changed {sitting: true}` → `sat`; `gm.teleported` → `cancelled`
 * The channel's own stops in `travel.start` happen before the channel exists, so they never
 * interrupt it. Respawn: `vitals.died` stores `LastDeath {x, z}`; `vitals.respawned` picks the
 * respawn point of the zone nearest to `LastDeath` (Euclidean; ties by content order) among those
 * whose `waystone` `hasDiscoveredWaystone`, then `movement.teleport(..., 'respawn')`, removes
 * `LastDeath` and emits `travel.respawn_point`. Without respawn points or `LastDeath` the zone
 * spawn stays.
 */
export function subscribeTravel(bus: EventBus, ctx: SimContext): void {
  const { world, content } = ctx;
  const moved = (entity: EntityId) => interruptChannel(ctx, entity, 'moved');
  const action = (entity: EntityId) => interruptChannel(ctx, entity, 'action');
  const attacked = (entity: EntityId) => interruptChannel(ctx, entity, 'attacked');

  bus.on('movement.started', ({ entity }) => moved(entity));
  bus.on('movement.steer_intent', ({ entity }) => moved(entity));
  bus.on('movement.stop_requested', ({ entity }) => moved(entity));
  bus.on('combat.auto_attack_started', ({ entity }) => action(entity));
  bus.on('skills.approach_started', ({ entity }) => action(entity));
  bus.on('skills.cast_started', ({ entity }) => action(entity));
  bus.on('skills.used', ({ entity }) => action(entity));
  bus.on('vitals.damaged', ({ entity }) => attacked(entity));
  bus.on('combat.attack_resolved', ({ dst }) => attacked(dst));
  bus.on('skills.hit', ({ dst }) => attacked(dst));
  bus.on('effects.applied', ({ entity, source, kind }) => {
    if ((kind === 'debuff' || kind === 'dot') && source !== entity) attacked(entity);
  });
  bus.on('rest.sit_changed', ({ entity, sitting }) => {
    if (sitting) interruptChannel(ctx, entity, 'sat');
  });
  bus.on('gm.teleported', ({ entity }) => {
    interruptChannel(ctx, entity, 'cancelled');
  });

  bus.on('vitals.died', ({ entity, x, z }) => {
    interruptChannel(ctx, entity, 'died');
    if (world.exists(entity)) world.add(entity, LastDeath, { x, z });
  });

  bus.on('vitals.respawned', ({ entity }) => {
    if (!world.exists(entity)) return;
    const death = world.get(entity, LastDeath);
    if (!death) return;
    world.remove(entity, LastDeath);
    const zone = zoneOf(ctx, entity);
    let best: { id: string; x: number; z: number } | null = null;
    let bestD = Number.POSITIVE_INFINITY;
    for (const point of zone?.respawn_points ?? []) {
      if (!hasDiscoveredWaystone(world, content, entity, point.waystone)) continue;
      const d = distance(point.point.x, point.point.z, death.x, death.z);
      if (d < bestD) {
        best = { id: point.id, x: point.point.x, z: point.point.z };
        bestD = d;
      }
    }
    if (!best) return;
    const spot = teleport(ctx, entity, best.x, best.z, 'respawn');
    if (!spot) return;
    bus.emit('travel.respawn_point', { entity, pointId: best.id, x: spot.x, z: spot.z });
  });
}
