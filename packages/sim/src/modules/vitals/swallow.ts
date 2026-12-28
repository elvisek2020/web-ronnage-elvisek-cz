/** P6 (docs/milestones/P6.md, `swallows_first`): a blow somebody does not feel at all, in the words of modules above `vitals`. */
import type { EntityId, World } from '../../core';

/** Takes the auto-attack that hits `target` now, and is used up by it; false = it does not. Draws nothing. */
export type BlowSwallower = (target: EntityId) => boolean;

const swallowers = new WeakMap<World, BlowSwallower[]>();

/** Adds a reason; modules above `vitals` call it from their own `subscribe`. The first one that takes the blow is the only one that pays. */
export function registerBlowSwallower(world: World, swallower: BlowSwallower): void {
  const list = swallowers.get(world);
  if (list) list.push(swallower);
  else swallowers.set(world, [swallower]);
}

/** `combat` asks once for an auto-attack that hit, before the shield; true = answer it with `swallowDamage`, never with `applyDamage`. */
export const isBlowSwallowed = (world: World, target: EntityId): boolean =>
  (swallowers.get(world) ?? []).some((takes) => takes(target));
