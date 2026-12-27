import type { EntityId } from '../../core';

export const HAZARDS_MODULE_ID = 'hazards';

/** System commands of the module (`actor` must be null). */
export const HAZARDS_COMMANDS = {
  /** Shelters a player character from the ground (`ShelterPayload`). */
  shelter: 'hazards.shelter',
} as const;

/**
 * `hazards.shelter` (docs/milestones/M4.18.md §2.3), queued by the room:
 * - `away: true` when the connection dropped or the character lingers after a combat logout: nobody burns who cannot act,
 *   until the next `shelter`;
 * - `away: false` with every `self` (join, takeover, return): safe until it moves, at most `grace_s`.
 */
export interface ShelterPayload {
  entity: EntityId;
  away: boolean;
}

export const HAZARDS_ERRORS = {
  forbidden: 'forbidden',
  invalid_payload: 'invalid_payload',
  /** No such player character. */
  not_found: 'not_found',
} as const;
export type HazardsError = (typeof HAZARDS_ERRORS)[keyof typeof HAZARDS_ERRORS];

export const HAZARDS_SYSTEMS = { burn: 'hazards.burn', crusts: 'hazards.crusts' } as const;
