import type { ChestSnapshot } from '@ronnage/shared';
import type { EntityId } from '../../core';
import type { ChestAction, ChestChange, ChestError } from './types';

declare module '../../core/events' {
  interface SimEvents {
    /**
     * M6.5: read both chests in the queue of the character (`INVENTORY.runExclusive`) and ALWAYS answer `chest.loaded`.
     * `withBag` = after a lost answer: also reload the bag, before that answer; asked for even when the window is closed.
     */
    'chest.load_requested': { entity: EntityId; npcId: string; withBag: boolean };
    /** M6.5: both chests as they are now (`chest_open`): at the opening, after a reading, and when a sort had nothing to do. */
    'chest.opened': { entity: EntityId; npcId: string; own: ChestSnapshot; shared: ChestSnapshot };
    /** M6.5: a committed change, once per character who has this chest open (`chest_delta`). */
    'chest.changed': { entity: EntityId; change: ChestChange; mine: boolean };
    /** M6.5: the ONLY source of `chest_rejected`: exactly one per refused or failed move, or opening that failed. */
    'chest.rejected': {
      entity: EntityId;
      npcId: string;
      action: ChestAction;
      reason: ChestError;
      /** `level_too_low`. */
      level?: number;
      /** Gold or places still needed. */
      missing?: number;
    };
  }
}
