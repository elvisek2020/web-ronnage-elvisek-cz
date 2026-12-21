/** Command types of the movement module (client intents: `actor` = the player's entity). */
export const MOVEMENT_COMMANDS = {
  moveTo: 'movement.move_to',
  stop: 'movement.stop',
} as const;

/** Payload of `movement.move_to` = the validated `move_to` protocol message. */
export interface MoveToPayload {
  /** Target in metres. */
  x: number;
  z: number;
  /** Client request number, echoed in `movement.started` (default 0). */
  seq?: number;
}

/** Payload of `movement.stop` = the validated `stop` protocol message. */
export interface StopPayload {
  seq?: number;
}

/**
 * `CommandResult.reason` codes of movement commands (check order: M2.md §5.3). The
 * server maps them to protocol `MoveRejectReason`s (`invalid_actor`/`invalid_payload` -> `invalid`).
 */
export const MOVEMENT_ERRORS = {
  /** No actor, or the actor lacks Position/InZone (destroyed, not a mobile entity). */
  invalid_actor: 'invalid_actor',
  /** Non-finite coordinates or a bad `seq`. */
  invalid_payload: 'invalid_payload',
  /** Target outside the zone rectangle. */
  out_of_bounds: 'out_of_bounds',
  /**
   * Straight line farther than `max_target_distance_m` (M4.2: only this; path length problems are
   * `detour`).
   */
  too_far: 'too_far',
  /**
   * M4.2 (ADR 0012): every path is longer than the search's length bound (the A* search proved it,
   * or reached the `max_search_nodes` cap); the smoothed path is longer than allowed (without
   * `allowPartial`: `max_path_length_m` / `maxPathLengthM`; with it: `max_detour_path_length_m`);
   * or the (possibly truncated) path has more than `max_waypoints` points.
   */
  detour: 'detour',
  /** Target blocked and no walkable cell within `snap_radius_m`. */
  blocked: 'blocked',
  /**
   * The search needed more nodes than this actor's search credit has left, or than the zone still
   * allows this tick (`search_nodes_when_busy` once the tick budget is used up). Retry later.
   */
  busy: 'busy',
  /** No path exists: the goal lies in another walkable region of the grid. */
  unreachable: 'unreachable',
  /** M3: the entity has `Immobile` (dead). Checked right after the payload (step 2b). */
  immobile: 'immobile',
} as const;
export type MovementError = (typeof MOVEMENT_ERRORS)[keyof typeof MOVEMENT_ERRORS];

/**
 * Why an entity stopped walking: `arrived` at the last waypoint, `stopped` by its own
 * `movement.stop`, `halted` by a game system through `stopMoving` (M3: in attack range, death,
 * respawn).
 */
export type StopReason = 'arrived' | 'stopped' | 'halted';

/** Options of `planMove` (M3): how game systems (combat, ai) make an entity walk. */
export interface PlanMoveOptions {
  /** Echoed in `movement.started` / `MovePath.seq` (default 0). */
  seq?: number;
  /** m/s; default: the entity's `MoveSpeed`, else `balance.movement.player_speed_mps`. */
  speed?: number;
  /** Module id stored in `MovePath.by` (absent = an own `move_to`). */
  by?: string;
  /**
   * Tighter path length limit in metres (default and upper bound:
   * `balance.movement.max_path_length_m`); also bounds the A* search area.
   */
  maxPathLengthM?: number;
  /**
   * M4.2 (ADR 0012), player `move_to` only: search up to
   * max(limit, `balance.movement.max_detour_path_length_m`) and, when the shortest path is longer
   * than the walk limit (`max_path_length_m` / `maxPathLengthM`), walk only its first limit metres
   * (`movement.started.partial = true`) instead of refusing. Default false (combat, AI).
   */
  allowPartial?: boolean;
}
