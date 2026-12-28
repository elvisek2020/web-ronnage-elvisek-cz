/**
 * M6.2 (ADR 0040, docs/milestones/M6.2.md §6.3–§6.5): types of the `travel` module.
 * FINAL CONTRACT (designer): ids, payloads, reasons, events. Bodies are W2's.
 */

/** Command types of the travel module. */
export const TRAVEL_COMMANDS = {
  /** `waystone_travel {to}` from the client (`actor` = the player's entity). */
  start: 'travel.start',
  /** R2.4: `portal_use {portalId}` from the client: the same channel, through a portal of the zone. */
  portal: 'travel.portal',
  /**
   * Trusted room command (actor null), payload `{entity}`: ends a running channel with reason
   * `cancelled` (takeover, disconnect linger, maintenance drain). No-op without a channel.
   */
  cancel: 'travel.cancel',
  /**
   * M4.17 (ADR 0062): trusted room command (actor null), payload `{entity, to}`: staff travel. Lands
   * beside the stone at once: no channel, no cooldown, no discovery, also in combat.
   */
  jump: 'travel.jump',
  /** D1b „Sejít se“: `party_meet {member}` from the client (`actor` = the player's entity). Refused only by `party.rejected`. */
  meet: 'travel.meet',
} as const;

/** Payload of `travel.start` = the validated protocol message without `seq`. */
export interface TravelStartPayload {
  to: string;
}

/** R2.4: payload of `travel.portal` = the validated protocol message without `seq`. */
export interface TravelPortalPayload {
  portalId: string;
}

/** D1b: payload of `travel.meet` = the validated protocol message. */
export interface TravelMeetPayload {
  /** Number of the friend in the own bond (`PartyMemberView.member`). */
  member: number;
}

/** Payload of `travel.cancel`. */
export interface TravelCancelPayload {
  entity: number;
}

/** M4.17: payload of `travel.jump`. */
export interface TravelJumpPayload {
  entity: number;
  to: string;
}

/** M4.17: `CommandResult.reason` codes of `travel.jump`, in check order. */
export const TRAVEL_JUMP_ERRORS = {
  /** An actor: clients never send this command. */
  forbidden: 'forbidden',
  invalid_payload: 'invalid_payload',
  /** No such player character in a known zone. */
  not_found: 'not_found',
  /** `balance.world` missing (travel off). */
  disabled: 'disabled',
  /** No waystone `to` in the zone of the character. */
  unknown: 'unknown',
  dead: 'dead',
  /** No free ground at the stone. */
  blocked: 'blocked',
} as const;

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
  /** R2.4, only `travel.portal`: farther from the portal than its `use_radius_m`. */
  not_at_portal: 'not_at_portal',
  /** R2.4, only `travel.portal`: the quest that opens it was not taken yet (`isPortalOpen`); always for a bot. */
  locked: 'locked',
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
  /** Stone, with `portal` the portal it goes through. */
  to: string | null;
  portal?: true;
  /** D1b: to a friend: `to` is the known stone nearest to him, and no cooldown of stones follows. */
  meet?: true;
  /** Full channel time (ms), 0 without a channel. */
  castMs: number;
  /** Channel time left (ms), 0 without a channel. */
  remainingMs: number;
  /** Cooldown left (ms), 0 = ready. */
  cooldownMs: number;
}
