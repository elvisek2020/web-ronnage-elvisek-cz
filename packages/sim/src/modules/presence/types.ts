import type { BuckleSteps } from '@ronnage/shared';

/** Command types of the presence module (system commands: `actor` must be null). */
export const PRESENCE_COMMANDS = {
  spawn: 'presence.spawn',
  despawn: 'presence.despawn',
} as const;

/** Why a player left the zone (persistence saves the position for every reason). */
export type DespawnReason = 'leave' | 'kicked' | 'shutdown';

export interface SpawnPayload {
  characterId: string;
  name: string;
  classId: string;
  /** Zone the sim simulates (the room's zone); its spawn point is the fallback position. */
  zoneId: string;
  /**
   * Saved position, or null for a fresh character / a character saved in another zone. A position
   * outside the zone, non-finite or on a blocked navigation cell (M2) is replaced by the zone
   * spawn point.
   */
  position: { x: number; z: number; heading: number } | null;
  /**
   * Saved HP/MP (M3). Absent or null = full. `hp <= 0` (the character logged out dead) means: spawn
   * at the zone spawn point and drop the saved vitals (respawn on rejoin, full HP/MP). Passed on in
   * `presence.player_entered.vitals` for the `vitals` module.
   */
  vitals?: { hp: number; mp: number } | null;
  /**
   * Saved level/XP/SP (M4). Absent or null = level 1, 0 XP, 0 SP. Validated as finite numbers
   * (else `invalid_payload`); clamping (level 1..max_level, 0 <= xp < xpToNext, sp >= 0) is done by
   * `progression`. Passed on unchanged in `presence.player_entered.progress`.
   */
  progress?: { level: number; xp: number; sp: number } | null;
  /**
   * M5 (docs/milestones/M5.md §4.5): the character's inventory loaded from the DB (starter kit
   * already granted). Absent or null = empty (tests, sim-runner without inventory). Validated
   * structurally here (`invalid_payload` when malformed); `vitals` derives the gear bonus from its
   * `equip:*` items and `inventory` keeps it. Passed on unchanged in
   * `presence.player_entered.inventory`.
   */
  inventory?: SpawnInventory | null;
  /**
   * M4.19 (ADR 0064): the character is a bot of the server. It plays by the same rules, but its deeds
   * never count in a town invasion (`events`), so real players keep their part of the reward.
   */
  bot?: boolean;
}

/** M5: = `InventorySnapshot` of @ronnage/shared (slot keys not checked here, see `inventory`). */
export interface SpawnInventory {
  revision: number;
  currency: number;
  items: Array<{ slot: string; instanceId: string; itemId: string; qty: number }>;
  /** V3 (ADR 0097): steps of the buckles; absent = none. */
  buckles?: BuckleSteps | undefined;
}

export interface DespawnPayload {
  characterId: string;
  reason: DespawnReason;
}

/** `CommandResult.reason` codes of presence commands. */
export const PRESENCE_ERRORS = {
  /** Command sent with a non-null actor (clients can never spawn or despawn). */
  forbidden: 'forbidden',
  invalid_payload: 'invalid_payload',
  unknown_zone: 'unknown_zone',
  unknown_class: 'unknown_class',
  already_present: 'already_present',
  not_present: 'not_present',
} as const;
