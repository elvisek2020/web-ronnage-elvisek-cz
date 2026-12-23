import { defineComponent, type EntityId, type World } from '../../core';

/**
 * M4.15 (docs/milestones/M4.15.md §6): the staff test mode of a player character; absent =
 * everything is off. The effects live in the owning modules (`movement` speed source `gm`,
 * `vitals.endless`, `vitals.one_hit`). Never persisted: it ends with the entity.
 */
export interface SuperMode {
  /** 1 = the speed switch is off. */
  speedFactor: number;
  health: boolean;
  oneHit: boolean;
}

export const SuperMode = defineComponent<SuperMode>('gm.super');

/** Everything off. */
export const SUPER_MODE_OFF: Readonly<SuperMode> = { speedFactor: 1, health: false, oneHit: false };

/** The entity's staff test mode (`SUPER_MODE_OFF` when it has none). */
export function superModeOf(world: World, entity: EntityId): Readonly<SuperMode> {
  return (world.exists(entity) ? world.get(entity, SuperMode) : undefined) ?? SUPER_MODE_OFF;
}
