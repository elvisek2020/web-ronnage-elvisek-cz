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
     * P1: also a find of the ebb (`addFind`, kind `find`, xp 0), answered with `find_found`.
     */
    'discovery.found': {
      entity: EntityId;
      kind: SimDiscoveryKind;
      id: string;
      xp: number;
      /** Only of a find: the day it belongs to. What is stored must say the same one. */
      day?: string;
    };
  }
}
