import type { EntityId } from '../../core';
import type { SimEncounterResult } from './types';

declare module '../../core/events' {
  interface SimEvents {
    /** R2.4: a character called its creature. */
    'encounters.started': { entity: EntityId; mob: EntityId; encounterId: string };
    /** R2.4: the next phase began (`phase` 1 = the first one), or the pauses are shorter from now on (`hurried`). */
    'encounters.changed': { entity: EntityId; mob: EntityId; encounterId: string; phase: number };
    /**
     * R2.4: the fight is over, once for each; right before that nothing of it burns any more. The creature leaves the world a
     * tick later, a beaten one after `balance.spawn.corpse_s`.
     */
    'encounters.ended': {
      entity: EntityId;
      mob: EntityId;
      encounterId: string;
      characterId: string;
      result: SimEncounterResult;
      /** Phase it ended in, 1 = the first one. */
      phase: number;
      ms: number;
    };
  }
}
