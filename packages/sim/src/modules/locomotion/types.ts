/** Command types of the locomotion module (client intents: `actor` = the player's entity). */
export const LOCOMOTION_COMMANDS = {
  setRun: 'locomotion.set_run',
} as const;

/** Payload of `locomotion.set_run` = the validated `set_run` protocol message (M4.5). */
export interface SetRunPayload {
  run: boolean;
}

/** `CommandResult.reason` codes of `locomotion.set_run`. */
export const LOCOMOTION_ERRORS = {
  /** No actor, or the actor has no `Run` component (not a player character). */
  invalid_actor: 'invalid_actor',
  /** The payload is not `{ run: boolean }`. */
  invalid_payload: 'invalid_payload',
} as const;
export type LocomotionError = (typeof LOCOMOTION_ERRORS)[keyof typeof LOCOMOTION_ERRORS];

/** Running state of one entity as the server projects it (`run_state` message). */
export interface RunState {
  /** The run intent (last `set_run` / `move_to.run`). */
  run: boolean;
  /** The combat lockout suppresses running now. */
  locked: boolean;
  /** run && !locked: paths planned now (and running ones) use `balance.movement.run_factor`. */
  active: boolean;
}
