/**
 * M4.18 (docs/milestones/M4.18.md §2, ADR 0070): ground that hurts. Additive to protocol 11: one S->C message, the
 * field `hazard` of `combat_events` entries and of `died`. FINAL CONTRACT (designer).
 *
 * A hazard id is the key of `balance.hazards.grounds` (a ground type of the map, today `ember`). Its name for the
 * player is `hazard.<id>.name`, the line of the death screen `hazard.<id>.death`.
 */

/**
 * S->C `hazard_state` (owner only): the own character stands on burning ground, or no longer does. Sent when the
 * answer changes (null at the earliest `balance.hazards.release_ms` after the last contact, so walking along a crack
 * is one state and not ten) and after every `self` while it burns. The damage itself comes as `combat_events` entries.
 */
export interface HazardStateMessage {
  hazard: string | null;
}

/** S->C messages of this file; `ServerMessages` extends it. */
export interface HazardServerMessages {
  hazard_state: HazardStateMessage;
}
