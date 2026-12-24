import { defineComponent } from '../../core';

/**
 * M4.5 (ADR 0016): running state of a player character, added on `presence.player_entered`
 * (intent off, not locked). Owned by `locomotion`; others read it through `runStateOf`.
 */
export interface Run {
  /** The player's run intent (`locomotion.set_run`). Not persisted: the client re-sends it. */
  intent: boolean;
  /**
   * `clock.nowMs` until which the combat lockout suppresses running; 0 = not locked. Raised to
   * now + `balance.movement.run_combat_lockout_s` by every swing or hit the entity deals or takes;
   * cleared sooner when the fight is over (`isFightOver` of `vitals`).
   */
  lockedUntilMs: number;
  /** intent && not locked, as last applied through `setSpeedFactor` (change detection). */
  active: boolean;
}

export const Run = defineComponent<Run>('locomotion.run');
