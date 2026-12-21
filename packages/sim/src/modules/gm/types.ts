import type { EntityId } from '../../core';

/** Command types of the gm module (system commands only: `actor` must be null). */
export const GM_COMMANDS = {
  teleport: 'gm.teleport',
} as const;

/**
 * `gm.teleport` (M4.7, docs/milestones/M4.7.md §7): moves a player entity to a point of its zone.
 * Queued by the server for the GM commands `teleport_to` (the GM to the target) and `summon` (the
 * target to the GM) after the role check and the audit write; never from a client message.
 */
export interface TeleportPayload {
  /** The player entity to move (must have `presence.player`, Position and InZone). */
  entity: EntityId;
  /** Destination in metres (snapped to the nearest walkable point within `snap_radius_m`). */
  x: number;
  z: number;
}

/** `CommandResult.reason` codes of gm commands. */
export const GM_ERRORS = {
  /** Sent with a non-null actor (clients can never teleport). */
  forbidden: 'forbidden',
  invalid_payload: 'invalid_payload',
  /** No such entity, or not a player character with Position + InZone. */
  not_found: 'not_found',
  /** Destination outside the zone or no walkable point within `balance.movement.snap_radius_m`. */
  blocked: 'blocked',
} as const;
export type GmError = (typeof GM_ERRORS)[keyof typeof GM_ERRORS];
