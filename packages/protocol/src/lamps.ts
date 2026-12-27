/**
 * P3 (docs/milestones/T2.md §4.7): lamps in the world anybody may light (`zone.lamps`). Additive in v11, nothing new from the client: lighting one is
 * `quest_use {objectId: <group>}`, answered by `quest_use_state` and `quest_rejected` like any other object.
 */

/** Bounds shared with the content (`LAMP_LIMITS` of @ronnage/content-schema, a content-build test keeps both in step). */
export const LAMP_WIRE_LIMITS = { maxGroups: 4, maxPoints: 4, maxIdLength: 32 } as const;

/**
 * S->C `lamps`: every group of the zone and which of its lamps burn. To every client of the zone when one is lit or goes out, and after every `self`
 * in a zone that has lamps. Count `leftMs` down from the moment of receipt; a lamp that burned out is told, too.
 */
export interface LampsMessage {
  groups: { id: string; lit: { point: number; leftMs: number }[] }[];
}

/** Extended by `ServerMessages` (server-messages.ts). */
export interface LampServerMessages {
  lamps: LampsMessage;
}
