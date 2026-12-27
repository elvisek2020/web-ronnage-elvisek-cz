import type { EntityId } from '../../core';
import type { RouteEndCause, RouteInfo, SteerEndReason, StopReason, TeleportReason } from './types';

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
       * target. Absent otherwise. M4.15: no longer produced while `balance.movement.route` is set.
       */
      partial?: boolean;
      /** M4.15 (ADR 0048): `points` are only the first leg of a longer walk to this destination. */
      route?: RouteInfo;
      /** P1: a current carries the entity (`MovePath.ride`), it did not ask for it. Absent otherwise. */
      ride?: true;
    };
    /**
     * M4.15 (ADR 0048): `movement.route` appended the next leg to a running long walk (same
     * `MovePath.seq`). `points` = the current position, the rest of the old leg up to the join and
     * the new leg. Without `route` this is the last leg. Not a new intent: never cancels anything.
     */
    'movement.extended': {
      entity: EntityId;
      seq: number;
      points: { x: number; z: number }[];
      /** m/s */
      speed: number;
      tick: number;
      /** A* node expansions spent on this leg. */
      searchNodes: number;
      route?: RouteInfo;
    };
    /**
     * M4.15 (ADR 0048): the rest of a long walk was given up (`endRoute`); the entity still walks to
     * (x, z), the end of its current leg. Not emitted when the whole path is replaced or removed.
     */
    'movement.route_ended': {
      entity: EntityId;
      seq: number;
      reason: RouteEndCause;
      x: number;
      z: number;
      tick: number;
    };
    /**
     * M4.5 (ADR 0016): `setSpeedFactor` changed the speed of a running path WITHOUT planning a
     * new one (no A*, `MovePath.seq`/`by` unchanged). `points` = the current position, then the
     * remaining waypoints; `speed` = the new speed. Not emitted for `fixedSpeed` paths. Unlike
     * `movement.started` it never cancels an auto-attack. The server sends it as `path` with
     * `retimed: true` to the owner.
     */
    'movement.retimed': {
      entity: EntityId;
      seq: number;
      points: { x: number; z: number }[];
      /** m/s */
      speed: number;
      tick: number;
      /** M4.15: the path is a leg of a longer walk (unchanged by the re-timing). */
      route?: RouteInfo;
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
    /**
     * M4.6 (ADR 0022): a steering intent with an angle was accepted while the entity was not
     * steering (inactive -> active; not emitted for a new angle while already steering; metrics).
     * The auto-attack cancel listens to `movement.steer_intent`, which covers every new intent.
     */
    'movement.steer_started': {
      entity: EntityId;
      seq: number;
      tick: number;
    };
    /**
     * M4.6 (review fix): EVERY accepted steering intent with an angle (a new `seq`, also a new
     * direction while already steering; never a heartbeat). `combat` ends the entity's auto-attack
     * on it (`command`), so a client cannot keep swinging while it moves with new intents. Emitted
     * after `movement.steer_started` when both apply.
     */
    'movement.steer_intent': {
      entity: EntityId;
      seq: number;
      angle: number;
      tick: number;
    };
    /**
     * M4.6: steering of intent `seq` ended (active -> inactive). `x`/`z` = position at the end.
     * The server sends the final `steer_ack {active: false, ended}` to the owner.
     */
    'movement.steer_ended': {
      entity: EntityId;
      seq: number;
      reason: SteerEndReason;
      x: number;
      z: number;
      tick: number;
    };
    /**
     * M6.2 (ADR 0040, docs/milestones/M6.2.md §6.4): `teleport` moved the entity (waystone
     * travel or a respawn point). Path and steering were stopped first (`movement.stopped` /
     * `movement.steer_ended` emitted before), the heading is kept. Like `gm.teleported`, the server
     * lets the owner's client snap; AOI picks the new position up in the same tick.
     */
    'movement.teleported': {
      entity: EntityId;
      x: number;
      z: number;
      heading: number;
      reason: TeleportReason;
    };
  }
}
