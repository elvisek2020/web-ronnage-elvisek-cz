import { defineComponent } from '../../core';

/**
 * M4.8 (ADR 0025): present while a player character sits and rests. Added by `rest.sit {sit:
 * true}`, removed by standing up (own command, own attack in reach or skill use, a swing or damage
 * taken, death). M4.9: always paired with the `rest` holder in `movement` `MoveHold`. Never persisted: a spawned character always stands. Owned by `rest`; others read it
 * through `isSitting` / `restStateOf`.
 */
export interface Sitting {
  /** `clock.nowMs` when the character sat down. */
  sinceMs: number;
}

export const Sitting = defineComponent<Sitting>('rest.sitting');
