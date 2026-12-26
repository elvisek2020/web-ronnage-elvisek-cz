import { defineComponent } from '../../core';

/** A player character in the zone. Exactly one entity per `characterId`. */
export interface Player {
  /** DB uuid of the character (stable across sessions; the entity id is not). */
  characterId: string;
  /** Display name as stored in the DB. */
  name: string;
  /** Content class id, e.g. `class.warden`. */
  classId: string;
  /** M4.19 (ADR 0064): a bot of the server (`SpawnPayload.bot`); absent = a player. */
  bot?: true;
}

export const Player = defineComponent<Player>('presence.player');

/**
 * R2.4: only these characters meet the entity: they alone see it, are struck by it and strike it. By character, not by entity: whoever
 * comes back has a new one. Everybody who looks for others asks `mayMeet` (module `aoi`). Written by `encounters`.
 */
export interface Private {
  readonly characterIds: readonly string[];
}

export const Private = defineComponent<Private>('presence.private');
