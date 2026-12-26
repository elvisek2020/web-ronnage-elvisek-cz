import type { EntityId, World } from '../../core';
import { Player, Private } from '../presence';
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

/** The characters a private entity belongs to, null = it is there for everybody. */
const circleOf = (world: World, entity: EntityId): readonly string[] | null =>
  world.get(entity, Private)?.characterIds ?? null;

/**
 * R2.4: may the two see, hear and hurt each other? The one question for the picture, for blows and marks and for whoever searches
 * by distance. Always true without `Private`. With it: one is a character the other belongs to, or both belong to the
 * same character (the creature and its mark). Symmetrical; an entity always meets itself.
 */
export function mayMeet(world: World, viewer: EntityId, entity: EntityId): boolean {
  if (viewer === entity) return true;
  const a = circleOf(world, viewer);
  const b = circleOf(world, entity);
  if (!a && !b) return true;
  const isIn = (circle: readonly string[], other: EntityId, others: readonly string[] | null) => {
    const characterId = world.get(other, Player)?.characterId;
    return (
      (characterId !== undefined && circle.includes(characterId)) ||
      (others?.some((id) => circle.includes(id)) ?? false)
    );
  };
  return (!a || isIn(a, entity, b)) && (!b || isIn(b, viewer, a));
}

const NOTHING: readonly EntityId[] = [];

/**
 * @internal `mayMeet` for every pair of a character and a private entity at once: which of `hidden` (all of them `Private`) belong to
 * a viewer. Nearly nobody has any, and eight fights with their marks and embers are forty entities to ask everybody about.
 */
export function hiddenByCharacter(
  world: World,
  hidden: readonly EntityId[],
): (viewer: EntityId) => readonly EntityId[] {
  const own = new Map<string, EntityId[]>();
  for (const entity of hidden) {
    for (const characterId of new Set(circleOf(world, entity))) {
      const list = own.get(characterId);
      if (list) list.push(entity);
      else own.set(characterId, [entity]);
    }
  }
  return (viewer) => {
    const characterId = own.size > 0 ? world.get(viewer, Player)?.characterId : undefined;
    return (characterId !== undefined && own.get(characterId)) || NOTHING;
  };
}
