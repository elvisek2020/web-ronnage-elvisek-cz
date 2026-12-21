import { defineComponent } from '../../core';

/**
 * AOI cell of every entity that has a Position (assigned by `aoi.update`, with hysteresis).
 * Read-only outside `aoi`.
 */
export interface AoiCell {
  cx: number;
  cz: number;
}

export const AoiCell = defineComponent<AoiCell>('aoi.cell');

/**
 * Marks an entity that observes its surroundings (players; added on `presence.player_entered`).
 * `visible` = entity ids it currently sees, ascending, always including itself once its first
 * `aoi.update` ran. Read-only outside `aoi` (use `visibleTo`).
 */
export interface AoiObserver {
  visible: number[];
}

export const AoiObserver = defineComponent<AoiObserver>('aoi.observer');
