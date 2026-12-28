import type { NavGrid } from '../spatial';

/** Command types of the movement module (client intents: `actor` = the player's entity). */
export const MOVEMENT_COMMANDS = {
  moveTo: 'movement.move_to',
  stop: 'movement.stop',
  /** M4.6 (ADR 0022): keyboard steering intent, payload `SteerPayload`. */
  steer: 'movement.steer',
  /**
   * M4.6 (review fix): trusted room command (never mapped from a client message), payload `{}`:
   * a new connection took the character over. Ends active steering (`superseded`) and forgets the
   * stored intent (`Steer` removed), so the new page's `seq` counter (it restarts at 0) can never
   * collide with the old page's last `seq` and be taken for a heartbeat.
   */
  steerReset: 'movement.steer_reset',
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
 * M4.6 (ADR 0022, docs/milestones/M4.6.md §4.2): payload of `movement.steer` = the validated
 * `steer` protocol message without `run` (the server enqueues `locomotion.set_run` first).
 */
export interface SteerPayload {
  /** 16-bit world heading (0 = +Z, 16384 = +X), null = stand. */
  angle: number | null;
  /** Client intent number; a new value starts a new intent, the same value is a heartbeat. */
  seq: number;
}

/**
 * M4.6: why steering ended (`movement.steer_ended`, `Steer.ended`; the server forwards it as
 * `steer_ack.ended`): `released` = `angle: null`; `expired` = no heartbeat for
 * `balance.movement.steer_timeout_s`; `immobile` = the entity got `Immobile` (died) while
 * steering; `superseded` = a path replaced it (`planMove`: own `move_to`, combat approach) or
 * `movement.stop`.
 */
export type SteerEndReason = 'released' | 'expired' | 'immobile' | 'superseded';

/**
 * M6.2: why `teleport` moved an entity (`movement.teleported.reason`). M4.17: `jump` = staff travel
 * (`travel.jump`). R2.2: `blink` = an own skill; nobody arrives anywhere, so it gives no shelter (`hazards`).
 */
export type TeleportReason = 'travel' | 'respawn' | 'jump' | 'blink';

/** M4.6: steering state of one entity as the server projects it (`steer_ack`). */
export interface SteerState {
  seq: number;
  /** null = stand. */
  angle: number | null;
  /** Steering now (angle set and not ended). */
  active: boolean;
  /** Ticks in which `movement.steer` applied intent `seq` (blocked steps count). */
  steps: number;
  /** The last applied step changed the position. */
  moved: boolean;
  /** m/s used by the last applied step (base speed x SpeedFactor), 0 before the first step. */
  speed: number;
  /** Sim tick of the last applied step (or of the end), -1 before the first. */
  tick: number;
  /** Present once the intent ended. */
  ended?: SteerEndReason;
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
   * `detour`). M4.15, own `move_to` with `balance.movement.route`: the straight line or the coarse
   * route is longer than `route.max_length_m` (in practice never).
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
  /**
   * M4.9 (docs/milestones/M4.9.md §4.1): the entity has `MoveHold` (seated, `rest`). Checked right
   * after `immobile` (step 2c) in `planMove` and in `movement.steer` (step 5b). Nothing changes:
   * no path, no steering, no events. The server reports it as protocol `immobile` with
   * `i18nKey` `error.sit_stand_first`.
   */
  held: 'held',
} as const;
export type MovementError = (typeof MOVEMENT_ERRORS)[keyof typeof MOVEMENT_ERRORS];

/**
 * Why an entity stopped walking: `arrived` at the last waypoint, `stopped` by its own
 * `movement.stop`, `halted` by a game system through `stopMoving` (M3: in attack range, death,
 * respawn), `steered` (M4.6) when a new steering intent replaced the path.
 */
export type StopReason = 'arrived' | 'stopped' | 'halted' | 'steered';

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
  /**
   * M4.15 (ADR 0048), player `move_to` only: with `balance.movement.route` a target that one exact
   * search does not cover is reached over a coarse route, refined leg by leg while walking
   * (`MovePath.route`). `allowPartial` then has no effect. Default false (combat, AI, loot).
   */
  allowRoute?: boolean;
  /**
   * D2 (ADR 0100): the ground this walker goes on instead of `navGridFor`: the same cells with more of them closed. What is closed there is a wall for this
   * search, not a price. Whether a goal lies on another piece of ground is still asked of the zone. Not together with `allowRoute`.
   */
  grid?: NavGrid;
}

/** M4.15: destination of a long walk as events carry it. */
export interface RouteInfo {
  x: number;
  z: number;
  /** Estimated metres from the first point of the event's `points` to the destination. */
  remainingM: number;
}

/** M4.15: why the rest of a long walk was given up (protocol `RouteEndReason`). */
export type RouteEndCause = 'combat' | 'interrupted';
