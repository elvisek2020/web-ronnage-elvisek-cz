import { defineComponent } from '../../core';

export interface Waypoint {
  x: number;
  z: number;
}

/**
 * Present while the entity walks; removed when it arrives or stops. Owned by `movement`; other
 * modules and the server adapter only read it (`isMoving`).
 */
export interface MovePath {
  /** Remaining waypoints, next one first; the last one is the (possibly snapped) target. */
  waypoints: Waypoint[];
  /** Metres per second. */
  speed: number;
  /** `seq` of the command that planned the path. */
  seq: number;
  /**
   * Module id of the game system that planned the path through `planMove` (M3: `combat` for
   * approaches, `ai` for wandering / returning home). Absent = the entity's own `move_to`.
   */
  by?: string;
}

export const MovePath = defineComponent<MovePath>('movement.path');

/**
 * The entity's own path-search allowance in A* nodes (M2 fairness, docs/modules/movement.md):
 * refills at `search_credit_per_s` up to `max_search_nodes`, lazily on the next `move_to`.
 * Absent = full. Owned and read only by `movement`.
 */
export interface SearchCredit {
  /** Nodes left at `atMs`. */
  nodes: number;
  /** Simulated time (`clock.nowMs`) of the last update. */
  atMs: number;
}

export const SearchCredit = defineComponent<SearchCredit>('movement.search_credit');

/**
 * Walking speed of an entity in m/s (M3). Used by `move_to` / `planMove` when no explicit speed is
 * given; absent = `balance.movement.player_speed_mps`. Set by `spawn` for mobs (content
 * `stats.move_speed`); M4 may set it for players (buffs). Other modules write it only through
 * `world.add` when they create the entity.
 */
export interface MoveSpeed {
  mps: number;
}

export const MoveSpeed = defineComponent<MoveSpeed>('movement.speed');

/**
 * The entity cannot walk (M3: dead). Written only through `setImmobile`; `move_to` / `planMove`
 * refuse with `immobile` while present.
 */
export interface Immobile {
  /** Module id that set it, e.g. `vitals`. */
  by: string;
}

export const Immobile = defineComponent<Immobile>('movement.immobile');
