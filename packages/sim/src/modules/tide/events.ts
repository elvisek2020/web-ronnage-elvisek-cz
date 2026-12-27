import type { EntityId } from '../../core';

declare module '../../core/events' {
  interface SimEvents {
    /**
     * P1: the four seconds in a running gully begin (`carry`) or are over without a ride or with one (null). Emitted when the answer changes,
     * never every tick; the server sends it as `tide_carry` to the owner.
     */
    'tide.carry_changed': {
      entity: EntityId;
      carry: { remainingMs: number; dir: number } | null;
    };
    /** P1: a ride begins or ends, whatever ended it. The server shows it as `PlayerState.ride`. */
    'tide.ride_changed': { entity: EntityId; riding: boolean };
  }
}
