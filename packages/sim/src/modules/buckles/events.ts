import type { EquipSlot } from '@ronnage/content-schema';
import type { EntityId } from '../../core';
import type { BucklesError } from './types';

declare module '../../core/events' {
  interface SimEvents {
    /**
     * V3: the ONLY source of `buckle_rejected`: exactly one per refused or failed `buckles.temper`, also for one that waited behind an automatic pickup.
     * What became of the steps says `inventory.buckles_changed`.
     */
    'buckles.rejected': {
      entity: EntityId;
      slot: EquipSlot | null;
      reason: BucklesError;
      /** `level_too_low`. */
      level?: number;
      /** Gold or grains still needed. */
      missing?: number;
    };
  }
}
