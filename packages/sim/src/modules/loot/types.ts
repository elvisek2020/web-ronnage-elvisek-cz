/**
 * Contract of the `loot` module (M5, docs/milestones/M5.md §4.3, ADR 0028). FROZEN for the build
 * phase (writer W1 implements, the server adapter W2 consumes).
 */

/** Player intents (`actor` = the player's entity). */
export const LOOT_COMMANDS = {
  pickup: 'loot.pickup',
  pickupNearest: 'loot.pickup_nearest',
} as const;

/** = protocol `loot_pickup`. */
export interface PickupPayload {
  lootId: number;
  seq?: number;
}
/** = protocol `loot_pickup_nearest`. */
export interface PickupNearestPayload {
  seq?: number;
}

/**
 * `CommandResult.reason` codes and `loot.pickup_failed.reason` (the server maps them 1:1 to
 * `LOOT_REJECT_REASONS`, except `invalid_payload`/`invalid_actor` → `invalid`).
 */
export const LOOT_ERRORS = {
  invalid_payload: 'invalid_payload',
  invalid_actor: 'invalid_actor',
  dead: 'dead',
  not_found: 'not_found',
  not_owner: 'not_owner',
  claimed: 'claimed',
  out_of_range: 'out_of_range',
  unreachable: 'unreachable',
  inventory_full: 'inventory_full',
  nothing_nearby: 'nothing_nearby',
  busy: 'busy',
  /** Only in `loot.pickup_failed` after the DB refused the pickup (`already_claimed`, error). */
  failed: 'failed',
} as const;
export type LootError = (typeof LOOT_ERRORS)[keyof typeof LOOT_ERRORS];

/** Why a drop left the world. */
export type LootRemovalReason = 'picked_up' | 'despawned' | 'evicted';

/** `MovePath.by` of a pickup approach (cancel rules ignore own approach paths). */
export const LOOT_MODULE_ID = 'loot';
