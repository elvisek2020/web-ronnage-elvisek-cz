import type { CommandHandler, World } from '../../core';
import type { InventoryMutation } from './types';

/**
 * Module-private bookkeeping of one simulation (docs/milestones/M5.md §4.4): the mutation id
 * counter and every mutation still waiting for its commit. Kept outside the entity, so a commit
 * that arrives after the player left still finds its mutation (loot removes the claimed drop).
 */
export interface InventoryState {
  nextMutationId: number;
  /** Pending mutations by id; insertion order = ascending ids. */
  pending: Map<number, InventoryMutation>;
  /**
   * M6: handlers of the player commands that may wait behind a background mutation, by command
   * type (`registerDeferrable`).
   */
  deferrable: Map<string, CommandHandler>;
}

const states = new WeakMap<World, InventoryState>();

/** The world's inventory state, created on first use. */
export function inventoryStateOf(world: World): InventoryState {
  let state = states.get(world);
  if (!state) {
    state = { nextMutationId: 1, pending: new Map(), deferrable: new Map() };
    states.set(world, state);
  }
  return state;
}
