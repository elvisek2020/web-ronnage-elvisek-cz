import type { EntityId, SimContext, World } from '../../core';
import { Position } from '../spatial';
import { HazardShelter, HazardTrace } from './components';

/** The hazard a character burns on now (`hazard_state` after every `self`), null = none. */
export function burningOn(world: World, entity: EntityId): string | null {
  return (world.exists(entity) && world.get(entity, HazardTrace)?.hazard) || null;
}

/** Shelters an entity from where it stands now; see `ShelterPayload`. No-op without `balance.hazards`. */
export function shelter(ctx: SimContext, entity: EntityId, away: boolean): void {
  const { world, clock, content } = ctx;
  const rules = content.balance.hazards;
  const position = world.exists(entity) ? world.get(entity, Position) : undefined;
  if (!rules || !position) return;
  world.add(entity, HazardShelter, {
    away,
    x: position.x,
    z: position.z,
    untilMs: clock.nowMs + rules.grace_s * 1000,
  });
}
