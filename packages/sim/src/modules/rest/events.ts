import type { EntityId } from '../../core';
import type { SitChangeReason } from './types';

declare module '../../core/events' {
  interface SimEvents {
    /**
     * M4.8: a player character sat down (`sitting: true`, reason `command`) or stood up. Emitted
     * exactly once per change, after `Sitting` and the regeneration factor were updated. The server
     * counts metrics from it and attaches `reason` to the next `sit_state`.
     */
    'rest.sit_changed': {
      entity: EntityId;
      sitting: boolean;
      reason: SitChangeReason;
    };
  }
}
