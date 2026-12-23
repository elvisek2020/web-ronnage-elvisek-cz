import type { EntityId } from '../../core';

/** Command types of the gm module (system commands only: `actor` must be null). */
export const GM_COMMANDS = {
  teleport: 'gm.teleport',
  /** M4.15 (docs/milestones/M4.15.md §6): the staff test mode of one player character. */
  super: 'gm.super',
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

/**
 * `gm.super` (M4.15): the WHOLE state of the staff test mode of a player character („Super režim“).
 * Queued by the server for `super_mode` after its role check and audit write, and with everything
 * off when the account loses its staff role; never from a client message.
 */
export interface SuperPayload {
  /** The player entity (must have `presence.player`). */
  entity: EntityId;
  /** Speed factor of the source `gm` (`SPEED_FACTOR_LIMITS`), 1 = the speed switch is off. */
  speedFactor: number;
  /** HP and MP stay at the maximum. */
  health: boolean;
  /** Direct hits on mobs always land and kill. */
  oneHit: boolean;
}

/** `CommandResult.reason` codes of gm commands. */
export const GM_ERRORS = {
  /** Sent with a non-null actor (clients can never send gm commands). */
  forbidden: 'forbidden',
  invalid_payload: 'invalid_payload',
  /** No such entity, or not a player character with Position + InZone. */
  not_found: 'not_found',
  /** Destination outside the zone or no walkable point within `balance.movement.snap_radius_m`. */
  blocked: 'blocked',
} as const;
export type GmError = (typeof GM_ERRORS)[keyof typeof GM_ERRORS];
