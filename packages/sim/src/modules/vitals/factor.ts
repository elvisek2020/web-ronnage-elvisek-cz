/** P3 (docs/milestones/T2.md §4.6): why a blow takes less (or more) from somebody, in the words of modules above `vitals`. */
import type { EntityId, World } from '../../core';

/** What a blow at `target` is multiplied by now, 1 = nothing changes. Pure: it is asked for every blow and draws nothing. */
export type DamageFactor = (target: EntityId) => number;

const factors = new WeakMap<World, DamageFactor[]>();

/** Adds a reason; modules above `vitals` call it from their own `subscribe`. Several multiply. */
export function registerDamageFactor(world: World, factor: DamageFactor): void {
  const list = factors.get(world);
  if (list) list.push(factor);
  else factors.set(world, [factor]);
}

/** @internal All reasons together. */
export const damageFactorOf = (world: World, target: EntityId): number =>
  (factors.get(world) ?? []).reduce((product, factor) => product * factor(target), 1);
