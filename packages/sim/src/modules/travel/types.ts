/**
 * M6.2 (ADR 0040, docs/milestones/M6.2.md §6.3–§6.5): types of the `travel` module.
 * FINAL CONTRACT (designer): ids, payloads, reasons, events. Bodies are W2's.
 */

/** Command types of the travel module. */
export const TRAVEL_COMMANDS = {
  /** `waystone_travel {to}` from the client (`actor` = the player's entity). */
  start: 'travel.start',
  /**
   * Trusted room command (actor null), payload `{entity}`: ends a running channel with reason
   * `cancelled` (takeover, disconnect linger, maintenance drain). No-op without a channel.
   */
  cancel: 'travel.cancel',
} as const;

/** Payload of `travel.start` = the validated protocol message without `seq`. */
export interface TravelStartPayload {
  to: string;
}

/** Payload of `travel.cancel`. */
export interface TravelCancelPayload {
  entity: number;
}

/**
 * `CommandResult.reason` codes of `travel.start`, in check order (M6.2.md §6.3). The server maps
 * them 1:1 to protocol `TRAVEL_REJECT_REASONS` (`invalid_actor`, `invalid_payload`, `disabled`
 * and unknown codes -> `invalid`).
 */
export const TRAVEL_ERRORS = {
  /** No actor, or not a player character with Position/InZone/Health. */
  invalid_actor: 'invalid_actor',
  /** Not `{to: snake_case string}`. */
  invalid_payload: 'invalid_payload',
  /** `balance.world` missing (travel off). */
  disabled: 'disabled',
  /** No waystone `to` in the zone. */
  unknown: 'unknown',
  dead: 'dead',
  /** Seated: stand up first (M4.9 rule). */
  sitting: 'sitting',
  /** A channel is already running. */
  busy: 'busy',
  /** `isInCombat` (balance.regen.out_of_combat_s). */
  in_combat: 'in_combat',
  /** Cooldown of the last completed jump not over. */
  cooldown: 'cooldown',
  /** No discovered stone within `balance.world.waystone_use_radius_m`. */
  not_at_waystone: 'not_at_waystone',
  /** Target not discovered. */
  not_discovered: 'not_discovered',
  /** Target = the stone the character stands at. */
  same: 'same',
} as const;
export type TravelError = (typeof TRAVEL_ERRORS)[keyof typeof TRAVEL_ERRORS];

/** Why a channel ended (event `travel.ended`, protocol `TRAVEL_END_REASONS`). */
export type SimTravelEndReason =
  'arrived' | 'moved' | 'action' | 'attacked' | 'died' | 'sat' | 'cancelled';
export const SIM_TRAVEL_END_REASONS = [
  'arrived',
  'moved',
  'action',
  'attacked',
  'died',
  'sat',
  'cancelled',
] as const;

/** Channel and cooldown of one character (query `travelStateOf`), relative to `nowMs`. */
export interface TravelState {
  to: string | null;
  /** Full channel time (ms), 0 without a channel. */
  castMs: number;
  /** Channel time left (ms), 0 without a channel. */
  remainingMs: number;
  /** Cooldown left (ms), 0 = ready. */
  cooldownMs: number;
}
