import type { EntityId } from '../../core';

declare module '../../core/events' {
  interface SimEvents {
    /**
     * M4.5: the run intent or the combat lockout of a player changed (also when the effective
     * speed did not, e.g. the intent changed while locked). The server sends `run_state` to the
     * owner. Not emitted on `presence.player_entered` (the server sends the initial state itself).
     */
    'locomotion.run_changed': {
      entity: EntityId;
      run: boolean;
      locked: boolean;
      /**
       * True only when this event reports the start of a lockout (unlocked → locked); false
       * when it reports an intent change during a running lockout, an unlock or no lock at all.
       * The server counts `ronnage_run_lockouts_total` from it.
       */
      lockStarted: boolean;
    };
  }
}
