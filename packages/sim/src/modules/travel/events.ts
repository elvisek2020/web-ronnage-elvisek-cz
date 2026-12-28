import type { EntityId } from '../../core';
import type { SimTravelEndReason } from './types';

declare module '../../core/events' {
  interface SimEvents {
    /** M6.2: `travel.start` accepted; the channel runs until `endsAtMs`. */
    'travel.started': {
      entity: EntityId;
      from: string;
      to: string;
      castMs: number;
      endsAtMs: number;
      /** R2.4: through the portal `to`. */
      portal?: true;
      /** D1b: to a friend, to the stone `to`; it sets no cooldown of stones. */
      meet?: true;
    };
    /**
     * M6.2: a channel ended. With `arrived` the jump happened in the same tick (after
     * `movement.teleported` with reason `travel`) and `cooldownUntilMs` is set; otherwise the
     * channel was interrupted and no cooldown starts.
     */
    'travel.ended': {
      entity: EntityId;
      to: string;
      reason: SimTravelEndReason;
      cooldownUntilMs: number;
      /** R2.4: through the portal `to`; the jump has the reason `jump`, no cooldown is set. */
      portal?: true;
      /** D1b: to a friend, to the stone `to`; it sets no cooldown of stones. */
      meet?: true;
    };
    /**
     * M6.2: after `vitals.respawned` the character was moved to a respawn point (nearest to its
     * last death among those with a discovered waystone). Emitted after `movement.teleported`
     * (reason `respawn`); not emitted when the zone spawn point is the choice.
     */
    'travel.respawn_point': {
      entity: EntityId;
      pointId: string;
      x: number;
      z: number;
    };
  }
}
