import type { EntityId } from '../../core';

declare module '../../core/events' {
  interface SimEvents {
    /**
     * `gm.teleport` moved a player (M4.7): its path was stopped (`movement.stopped`, reason
     * `halted`, emitted first) and Position set to (x, z) with the heading kept. AOI and the
     * state projection pick the new position up in the same tick; clients snap (jump > snap
     * distance, like a respawn).
     */
    'gm.teleported': { entity: EntityId; x: number; z: number; heading: number };
    /**
     * M4.15: `gm.super` changed the staff test mode of a player (also to all off). The server sends
     * `super_state` to the owner in the same step. Not emitted when nothing changed.
     */
    'gm.super_changed': {
      entity: EntityId;
      speedFactor: number;
      health: boolean;
      oneHit: boolean;
    };
  }
}
