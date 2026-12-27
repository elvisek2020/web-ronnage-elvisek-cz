/**
 * P1 „Moře se vrací“ (docs/milestones/T1.md §4.2, ADR 0095). Additive in v11, no message from the client: the boat is a `portal_use`, the find of
 * the day a `quest_use` of `FIND_OBJECT_ID`. **Nothing here says when the water comes:** both sides ask the clock (`tideAt` of
 * @ronnage/shared). `path.ride` and `PlayerState.ride` say who is being carried.
 */

/** The four seconds before the current takes the character along. */
export interface TideCarry {
  /** Until it does. */
  remainingMs: number;
  /** Where it goes: heading in radians, 0 = +Z, a quarter turn = +X. */
  dir: number;
}

/**
 * S->C `tide_carry` (owner only): the character stands in a running gully and will be carried, or no longer (null: it stepped out, the ride
 * began, the current stopped). Sent when the answer changes and after every `self` while it counts.
 */
export interface TideCarryMessage {
  carry: TideCarry | null;
}

/**
 * S->C `finds` (owner only): what the character has, and whether something lies on the sand for it today. After every `self` once its discoveries are
 * known, after a find and when the day changes. Not at all in a zone without `tide.finds`.
 */
export interface FindsMessage {
  /** Ids in the order of `zone.tide.finds.ids`. */
  found: string[];
  /** Index into `zone.tide.finds.places`, null = nothing more today (or ever). */
  place: number | null;
}

/** S->C `find_found` (owner only): the character has just found this one, and it is stored. A `finds` follows. */
export interface FindFoundMessage {
  id: string;
}

/** Extended by `ServerMessages` (server-messages.ts). */
export interface TideServerMessages {
  tide_carry: TideCarryMessage;
  finds: FindsMessage;
  find_found: FindFoundMessage;
}
