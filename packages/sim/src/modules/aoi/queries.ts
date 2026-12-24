import type { EntityId, World } from '../../core';
import { AoiCell, AoiObserver, cellKey } from './components';

/** Entities the observer currently sees (ascending, incl. itself); empty for non-observers. */
export function visibleTo(world: World, observer: EntityId): readonly EntityId[] {
  return world.get(observer, AoiObserver)?.visible ?? [];
}

export interface AoiStats {
  /** Entities with an AoiCell. */
  tracked: number;
  /** Distinct cells holding at least one tracked entity. */
  occupiedCells: number;
  observers: number;
}

/** Cheap counters for server metrics (`ronnage_aoi_cells`). */
export function aoiStats(world: World): AoiStats {
  const tracked = world.query(AoiCell);
  const cells = new Set<number>();
  for (const entity of tracked) {
    const { cx, cz } = world.require(entity, AoiCell);
    cells.add(cellKey(cx, cz));
  }
  return {
    tracked: tracked.length,
    occupiedCells: cells.size,
    observers: world.query(AoiObserver).length,
  };
}
