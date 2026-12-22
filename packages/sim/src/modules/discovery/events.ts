import type { EntityId } from '../../core';
import type { SimDiscoveryKind } from './types';

declare module '../../core/events' {
  interface SimEvents {
    /**
     * M6.2: a living player character discovered a waystone (within
     * `balance.world.waystone_discover_radius_m`) or a landmark area (`discover` / `vista`) for
     * the first time. Emitted once per id and entity, after `Discoveries` was updated and, for a
     * `discover` area with xp > 0, after `progression.grantXp` (source null). The server persists
     * it (`INSERT … ON CONFLICT DO NOTHING`) and sends `discovery_found`.
     */
    'discovery.found': {
      entity: EntityId;
      kind: SimDiscoveryKind;
      id: string;
      xp: number;
    };
  }
}
