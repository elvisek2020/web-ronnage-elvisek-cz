import { defineComponent } from '../../core';
import type { SteerEndReason } from './types';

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
  /**
   * M4.5 (ADR 0016): the path was planned with an explicit `PlanMoveOptions.speed` (AI strolls).
   * Such paths keep their speed when the entity's `SpeedFactor` changes (no re-timing).
   */
  fixedSpeed?: boolean;
  /**
   * M4.15 (ADR 0048): the rest of a long walk beyond the last waypoint (own `move_to` only). Absent
   * = the last waypoint is the destination. It lives inside the path, so whatever replaces or
   * removes the path ends the route too. `movement.route` appends the next leg while walking.
   */
  route?: PathRoute;
  /** R2.1: a straight run of a skill (`dash`), no wish to walk: an auto-attack survives it and waits for its end. */
  dash?: true;
  /** P1 (ADR 0095): the current of a gully carries the entity along it (module `tide`), always with `fixedSpeed`; `path.ride` tells the owner. */
  ride?: true;
}

/** M4.15: the not yet planned rest of a walk (docs/modules/movement.md, „Dlouhé cesty“). */
export interface PathRoute {
  /** Destination (snapped, walkable). */
  goal: Waypoint;
  /** Nodes of the zone's `RouteGraph` from the start's part to the goal's part. Never mutated. */
  nodes: readonly number[];
  /** Index into `nodes` the next leg starts with. */
  next: number;
  /** Estimated metres from the last waypoint to `goal`. */
  remainingM: number;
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

/**
 * P4 (docs/milestones/T2.md §4.2, `encounter.stands`): something that is no walker at all: it takes no step and never turns to anybody, whatever strikes it
 * and whatever it does. No `Immobile`: whoever that holds cannot act and is spared, this one fights. Put on once, by `encounters`.
 */
export interface Planted {
  /** Module id that set it. */
  by: string;
}

export const Planted = defineComponent<Planted>('movement.planted');

/**
 * M4.9 (ADR 0025 addendum, docs/milestones/M4.9.md §4.1): the entity is held in place by game
 * modules (`rest`: seated). Unlike `Immobile` (dead, rooted) it is a SET of holders, so two modules
 * never lift each other's hold. While present, every own movement intent is refused with
 * `MOVEMENT_ERRORS.held` WITHOUT side effects: `move_to` / `planMove` (also approach paths of
 * `combat` and `loot`) and a new `movement.steer` intent; heartbeats never revive a refused intent.
 * Written only through `setMoveHold`; read through `isMoveHeld`. Never persisted.
 */
export interface MoveHold {
  /** Module ids holding the entity, sorted, never empty (the component is removed instead). */
  by: string[];
}

export const MoveHold = defineComponent<MoveHold>('movement.hold');

/**
 * M4.5 (ADR 0016): multiplier of the entity's walking speed (`MoveSpeed`, else
 * `player_speed_mps`) for paths planned without an explicit speed; absent = 1. Written only
 * through `setSpeedFactor` (module `locomotion`: running; later buffs), which also re-times a
 * running path. Read by `planMove` and `speedFactorOf`.
 */
export interface SpeedFactor {
  factor: number;
}

export const SpeedFactor = defineComponent<SpeedFactor>('movement.speed_factor');

/**
 * M7 (ADR 0031 §5): the factor of each source of `SpeedFactor` (`locomotion` = running,
 * `effects` = buffs/slows, M4.15 `gm` = staff super mode). `SpeedFactor.factor` is their product in source-id order (`effects`
 * before `gm` before `locomotion`), clamped to `SPEED_FACTOR_LIMITS`. Private to `movement`; written only
 * through `setSpeedFactor`.
 */
export interface SpeedSources {
  bySource: Record<string, number>;
}
export const SpeedSources = defineComponent<SpeedSources>('movement.speed_sources');

/**
 * M4.18 (ADR 0070, docs/modules/movement.md „Zem, která bolí“): hazards (`balance.hazards.grounds`) the entity is at home
 * on: its paths take no way round them. Set by `spawn` from `mob.hazard_proof`; absent = it avoids them all.
 */
export interface GroundProof {
  ids: readonly string[];
}
export const GroundProof = defineComponent<GroundProof>('movement.ground_proof');

/**
 * M4.6 (ADR 0022, docs/milestones/M4.6.md §4.1): keyboard steering intent of an entity (players).
 * Added by the first `movement.steer`, kept afterwards (an ended intent stays with `active: false`
 * so heartbeats of its `seq` cannot revive it). Owned by `movement`; others read it through
 * `steerStateOf` / `steerVelocityOf`. Position while steering is an exact multiple of 1/1024 m.
 */
export interface Steer {
  seq: number;
  /** 16-bit world heading; null = stand (released). */
  angle: number | null;
  active: boolean;
  /** `clock.nowMs` of the last `movement.steer` with this seq (heartbeat). */
  heardAtMs: number;
  /** Ticks in which the steer system applied this intent (blocked steps count). */
  steps: number;
  /** The last applied step changed the position. */
  moved: boolean;
  /** m/s of the last applied step; 0 before the first. */
  speed: number;
  /** Tick of the last applied step or of the end; -1 before the first. */
  tick: number;
  ended?: SteerEndReason;
}

export const Steer = defineComponent<Steer>('movement.steer');
