import { defineComponent } from '../../core';

/**
 * M4.8 (ADR 0025): present while a player character sits and rests. Added by `rest.sit {sit:
 * true}`, removed by standing up (own command, own movement or attack, a swing or damage taken,
 * death). Never persisted: a spawned character always stands. Owned by `rest`; others read it
 * through `isSitting` / `restStateOf`.
 */
export interface Sitting {
  /** `clock.nowMs` when the character sat down. */
  sinceMs: number;
}

export const Sitting = defineComponent<Sitting>('rest.sitting');
