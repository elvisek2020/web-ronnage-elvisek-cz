/**
 * M6.2 (ADR 0040, docs/milestones/M6.2.md §6.2): types of the `discovery` module.
 * FINAL CONTRACT (designer): ids, payloads, reasons, events. Bodies are W2's.
 */

/** Command types of the discovery module. */
export const DISCOVERY_COMMANDS = {
  /**
   * Trusted room command (actor null, never mapped from a client message), payload
   * `DiscoveryRestorePayload`: the discoveries loaded from the DB for a freshly spawned (or taken
   * over / reconnected) character. Replaces the entity's `Discoveries` with the union of the
   * payload and what it already has (never forgets), drops ids unknown to the zone and emits no
   * `discovery.found`. Queued by the room right after `presence.spawn` in the same tick.
   */
  restore: 'discovery.restore',
} as const;

/** Payload of `discovery.restore`. */
export interface DiscoveryRestorePayload {
  entity: number;
  /** Waystone ids of the zone (unknown ids are ignored). */
  waystones: string[];
  /** Landmark area ids of the zone (`discover` / `vista` areas; unknown ids are ignored). */
  landmarks: string[];
  /**
   * Review fix: true when the room could not load the stored set (DB error). The scan then pauses
   * for the entity (no discovery, no XP) until a restore without `unknown` (the room retries the
   * load on autosave). Omitted / false = the set is complete.
   */
  unknown?: boolean;
  /** P1: finds of the ebb (`zone.tide.finds.ids`; unknown ids are ignored). Omitted = none. */
  finds?: StoredFind[];
}

/** `CommandResult.reason` codes of `discovery.restore`. */
export const DISCOVERY_ERRORS = {
  /** The command had an actor (clients can never restore). */
  forbidden: 'forbidden',
  invalid_payload: 'invalid_payload',
  /** The entity does not exist or is no player character in a known zone. */
  not_found: 'not_found',
} as const;
export type DiscoveryError = (typeof DISCOVERY_ERRORS)[keyof typeof DISCOVERY_ERRORS];

/**
 * Kinds of discoveries (DB `character_discovery.kind`). Protocol `DISCOVERY_KINDS` are the first two; P1: a `find` is stored like them and told
 * by messages of its own (`find_found`, `finds`).
 */
export const SIM_DISCOVERY_KINDS = ['waystone', 'landmark', 'find'] as const;
export type SimDiscoveryKind = (typeof SIM_DISCOVERY_KINDS)[number];

/** P1: a stored find with the day it was found on (`YYYY-MM-DD`, the day of the contracts). */
export interface StoredFind {
  id: string;
  day: string;
}

/** What a character knows (query `discoveriesOf`); ids sorted ascending. */
export interface DiscoveryState {
  /** Includes `known_by_default` stones of the zone. */
  waystones: readonly string[];
  landmarks: readonly string[];
}
