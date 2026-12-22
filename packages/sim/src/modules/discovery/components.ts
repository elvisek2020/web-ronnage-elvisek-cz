import { defineComponent } from '../../core';

/**
 * M6.2: discoveries of a player character (added on `presence.player_entered` with nothing,
 * filled by `discovery.restore` and the scan). Sorted, duplicate-free id lists; `known_by_default`
 * stones are NOT stored here (the query adds them). Owned by `discovery`; others use the queries.
 */
export interface Discoveries {
  waystones: string[];
  landmarks: string[];
}
export const Discoveries = defineComponent<Discoveries>('discovery.discoveries');

/**
 * M6.2 (module internal): the tick in which the player entity entered the zone. The scan skips the
 * entity in that tick, because the room queues `discovery.restore` from the `presence.player_entered`
 * handler and it only runs at the start of the next tick: without the skip a character spawning
 * at a known stone or inside a known landmark would "discover" it again (and get its XP twice).
 */
export interface DiscoveryEntered {
  tick: number;
}
export const DiscoveryEntered = defineComponent<DiscoveryEntered>('discovery.entered');

/**
 * M6.2 review fix (module internal): the room could not load the character's stored discoveries
 * (`discovery.restore {unknown: true}`). While set, the scan skips the entity: re-entering a stored
 * landmark must not pay its discovery XP again. A later restore without `unknown` (the room
 * retries the load on autosave) removes it.
 */
export type DiscoveryUnknown = Record<string, never>;
export const DiscoveryUnknown = defineComponent<DiscoveryUnknown>('discovery.unknown');
