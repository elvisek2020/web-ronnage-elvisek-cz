import type { EntityId } from '../../core';
import type { DespawnReason, SpawnInventory } from './types';

declare module '../../core/events' {
  interface SimEvents {
    /** A player entity was created by `presence.spawn` (position already resolved). */
    'presence.player_entered': {
      entity: EntityId;
      characterId: string;
      name: string;
      classId: string;
      x: number;
      z: number;
      heading: number;
      /**
       * M3: saved HP/MP from `SpawnPayload.vitals` (only when given and hp > 0). Absent = full.
       * Additive optional field: existing listeners are unaffected.
       */
      vitals?: { hp: number; mp: number };
      /**
       * M4: saved level/XP/SP from `SpawnPayload.progress` (also for a character saved dead).
       * Absent = level 1, 0 XP, 0 SP. `vitals` derives max HP/MP from `progress.level`.
       */
      progress?: { level: number; xp: number; sp: number };
      /** M5: `SpawnPayload.inventory` when given (absent = empty inventory). */
      inventory?: SpawnInventory;
    };
    /**
     * Emitted by `presence.despawn` BEFORE the entity is destroyed (then `entity.destroyed`
     * follows). Carries the last position so persistence can save it.
     */
    'presence.player_left': {
      entity: EntityId;
      characterId: string;
      x: number;
      z: number;
      heading: number;
      reason: DespawnReason;
    };
  }
}
