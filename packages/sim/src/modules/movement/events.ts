import type { EntityId } from '../../core';
import type { StopReason } from './types';

declare module '../../core/events' {
  interface SimEvents {
    /**
     * `movement.move_to` planned a path (also when it replaces a running one; no `stopped` in
     * between). Emitted from the command handler, before the entity moves this tick.
     */
    'movement.started': {
      entity: EntityId;
      seq: number;
      /** Position when planned first, then the smoothed corners, the target last. */
      points: { x: number; z: number }[];
      /** m/s */
      speed: number;
      /** Tick in which the path was planned. */
      tick: number;
      /** A* node expansions of the search (deterministic; for metrics). */
      searchNodes: number;
      /**
       * M4.2 (ADR 0012): `true` when the path was cut to the walk limit because the shortest path
       * is longer (`PlanMoveOptions.allowPartial`); `points` then end at the cut point, not at the
       * target. Absent otherwise.
       */
      partial?: boolean;
    };
    /** The entity stopped walking (arrived at the last waypoint, or `movement.stop`). */
    'movement.stopped': {
      entity: EntityId;
      reason: StopReason;
      x: number;
      z: number;
      heading: number;
    };
    /**
     * A successful `movement.stop` command (M3): emitted on every accepted stop, after
     * `movement.stopped` when the entity was walking, and also when it was not walking (an
     * attacker swinging in reach has no path). `combat` ends the auto-attack on it.
     */
    'movement.stop_requested': {
      entity: EntityId;
    };
  }
}
