import { defineComponent } from '../../core';

/** A player character in the zone. Exactly one entity per `characterId`. */
export interface Player {
  /** DB uuid of the character (stable across sessions; the entity id is not). */
  characterId: string;
  /** Display name as stored in the DB. */
  name: string;
  /** Content class id, e.g. `class.warden`. */
  classId: string;
}

export const Player = defineComponent<Player>('presence.player');
