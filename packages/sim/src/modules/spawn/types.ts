/** Command types of the spawn module (system commands: `actor` must be null). */
export const SPAWN_COMMANDS = {
  /** Creates every spawn slot of a zone and its first mobs (ZoneRoom.onCreate, sim-runner, tests). */
  populate: 'spawn.populate',
} as const;

export interface PopulatePayload {
  zoneId: string;
}

export const SPAWN_ERRORS = {
  forbidden: 'forbidden',
  invalid_payload: 'invalid_payload',
  unknown_zone: 'unknown_zone',
  /** The zone was populated already in this simulation. */
  already_populated: 'already_populated',
} as const;
export type SpawnError = (typeof SPAWN_ERRORS)[keyof typeof SPAWN_ERRORS];
