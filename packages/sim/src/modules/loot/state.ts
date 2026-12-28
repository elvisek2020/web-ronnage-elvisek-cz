import type { EntityId, World } from '../../core';

/**
 * Module-private bookkeeping of one simulation: the last known HP of every mob (after its last
 * hit, refreshed at the end of each tick by `loot.expire`), so the damage tally can count only
 * the HP a killing blow really took (no overkill, ADR 0028). Never shared between worlds.
 */
export interface LootState {
  lastHp: Map<EntityId, number>;
  /**
   * M4.10 (docs/milestones/M4.10.md §4.2 step 3): drops the automatic pickup already reported as
   * `inventory_full` to a player (player entity → drop entities), so the quiet "bag full" line comes
   * at most once per (player, drop). Forgotten on `loot.removed` of the drop, `entity.destroyed` of
   * the player and whenever the player switches auto pickup (`loot.set_auto` with a new value).
   */
  autoFullNotified: Map<EntityId, Set<EntityId>>;
  /**
   * M4.10 (review security-1): drops whose AUTOMATIC claim by a player failed in the DB (`failed`:
   * conflict, invalid_state, not_found, db_error). The automatic pickup never claims such a
   * (player, drop) pair again (no retry storm against a struggling DB); a manual pickup still may.
   * Forgotten on `loot.removed` of the drop and `entity.destroyed` of the player; a pair of
   * `autoConflicts` also once the bag was read again.
   */
  autoFailed: Map<EntityId, Set<EntityId>>;
  /**
   * Pairs of `autoFailed` whose claim only met a bag older than the one in the DB (`conflict`): nothing is wrong with
   * the drop, `inventory.reloaded` of the player lets the automatic pickup try it again.
   */
  autoConflicts: Map<EntityId, Set<EntityId>>;
}

const states = new WeakMap<World, LootState>();

export function lootStateOf(world: World): LootState {
  let state = states.get(world);
  if (!state) {
    state = {
      lastHp: new Map(),
      autoFullNotified: new Map(),
      autoFailed: new Map(),
      autoConflicts: new Map(),
    };
    states.set(world, state);
  }
  return state;
}
