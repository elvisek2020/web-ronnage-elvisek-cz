import type { EntityId, World } from '../../core';

/**
 * Module-private bookkeeping of one simulation: the last known HP of every mob (after its last
 * hit, refreshed at the end of each tick by `loot.expire`), so the damage tally can count only
 * the HP a killing blow really took (no overkill, ADR 0028). Never shared between worlds.
 */
export interface LootState {
  lastHp: Map<EntityId, number>;
}

const states = new WeakMap<World, LootState>();

export function lootStateOf(world: World): LootState {
  let state = states.get(world);
  if (!state) {
    state = { lastHp: new Map() };
    states.set(world, state);
  }
  return state;
}
