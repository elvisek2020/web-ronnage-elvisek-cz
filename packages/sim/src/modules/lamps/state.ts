import type { World } from '../../core';

/** `<zone>:<group>` → point → until when it burns (`clock.nowMs`). Nothing of it is stored: after a restart they are out. */
export type LitLamps = Map<string, Map<number, number>>;

const states = new WeakMap<World, LitLamps>();

/** @internal */
export function litLampsOf(world: World): LitLamps {
  let state = states.get(world);
  if (!state) states.set(world, (state = new Map<string, Map<number, number>>()));
  return state;
}
