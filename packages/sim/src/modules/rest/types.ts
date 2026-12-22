/**
 * M4.8 (ADR 0025, docs/milestones/M4.8.md §5): types of the `rest` module.
 * FINAL CONTRACT (designer): ids, payloads, reasons. Bodies of commands and subscriptions are W1's.
 */

/** Command types of the rest module (client intent: `actor` = the player's entity). */
export const REST_COMMANDS = {
  /** `sit {sit}` from the client: sit down (`true`) or stand up (`false`). */
  sit: 'rest.sit',
} as const;

/** Payload of `rest.sit` = the validated `sit` protocol message. */
export interface SitPayload {
  sit: boolean;
}

/**
 * `CommandResult.reason` codes of `rest.sit` (check order: M4.8.md §5.2). The server maps them to
 * `SIT_REJECT_REASONS` (`invalid_actor` / `invalid_payload` and unknown reasons -> `invalid`).
 * Standing up (`sit: false`) is never refused for a valid player actor.
 */
export const REST_ERRORS = {
  /** No actor, or the actor is not a player character (no `presence.player` / Health). */
  invalid_actor: 'invalid_actor',
  /** The payload is not `{ sit: boolean }`. */
  invalid_payload: 'invalid_payload',
  /** Sitting down while dead. */
  dead: 'dead',
  /** Sitting down within `balance.regen.out_of_combat_s` of the last own swing or hit (`isInCombat`). */
  in_combat: 'in_combat',
} as const;
export type RestError = (typeof REST_ERRORS)[keyof typeof REST_ERRORS];

/**
 * Why the seated state changed (event `rest.sit_changed`, protocol `SIT_CHANGE_REASONS`):
 * `command` = own `rest.sit`; `action` = own attack in reach or skill use stood the character up
 * (M4.9: own movement no longer does, it is refused while seated);
 * `attacked` = a swing at it (hit or miss) or damage; `died` = death while seated.
 */
export type SitChangeReason = 'command' | 'action' | 'attacked' | 'died';

/** Seated state of one player character (query `restStateOf`). */
export interface RestState {
  sitting: boolean;
  /** `clock.nowMs` when it sat down; null while standing. */
  sinceMs: number | null;
}
