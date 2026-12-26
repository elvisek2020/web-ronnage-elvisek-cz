/**
 * R2.2: where a figure that is only drawn may run (`flight.ts`): the collision grid of the zone as the client has it, and from whom: where
 * the one stood who beat it. One for the page, as the cover of the world (`world-cover.ts`): the feature `people` sets both, whoever
 * draws a flight asks.
 */
import { isUnitWalkable, toSteerUnits, type CollisionGrid } from '@ronnage/shared';
import type { Walkable } from './flight';

let walkable: Walkable | null = null;

export function setFreeGround(grid: CollisionGrid | null): void {
  walkable = grid && ((x, z) => isUnitWalkable(grid, toSteerUnits(x), toSteerUnits(z)));
}

/** Null = no map: everything counts as free. */
export const freeGround = (): Walkable | null => walkable;

interface Place {
  readonly x: number;
  readonly z: number;
}

const beaten = new Map<number, Place>();

/** Said before the state calls it dead: the blow comes first (`combat_events`). */
export const setBeatenBy = (id: number, { x, z }: Place): void => void beaten.set(id, { x, z });

/** Null = nobody saw who it was. */
export const beatenBy = (id: number): Place | null => beaten.get(id) ?? null;

const running = new Map<number, Place>();

/** Where somebody who runs off is drawn now, said every frame by whoever draws him; his body in the state stays where he was beaten. */
export const setRunningAt = (id: number, x: number, z: number): void =>
  void running.set(id, { x, z });

/** Null = he does not run. */
export const runningAt = (id: number): Place | null => running.get(id) ?? null;

/** One that is gone, or everybody. */
export function forgetBeaten(id?: number): void {
  for (const places of [beaten, running]) {
    if (id === undefined) places.clear();
    else places.delete(id);
  }
}
