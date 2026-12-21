/** Command types of the vitals module. */
export const VITALS_COMMANDS = {
  /** Client intent (`actor` = the dead player's entity): back to the town spawn point. */
  respawn: 'vitals.respawn',
} as const;

/** Payload of `vitals.respawn` = the validated `respawn` protocol message (empty). */
export type RespawnPayload = Record<string, never>;

/** `CommandResult.reason` codes of vitals commands (server maps to `COMBAT_REJECT_REASONS`). */
export const VITALS_ERRORS = {
  /** No actor, or the actor lacks Health/Position/InZone. */
  invalid_actor: 'invalid_actor',
  invalid_payload: 'invalid_payload',
  /** `respawn` while alive. */
  not_dead: 'not_dead',
} as const;
export type VitalsError = (typeof VITALS_ERRORS)[keyof typeof VITALS_ERRORS];
