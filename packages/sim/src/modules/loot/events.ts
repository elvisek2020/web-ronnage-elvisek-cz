import type { EntityId } from '../../core';
import type { LootError, LootRemovalReason } from './types';

declare module '../../core/events' {
  interface SimEvents {
    /** A drop fell (one event per drop; emitted after the entity has all its components). */
    'loot.dropped': {
      entity: EntityId;
      itemId: string;
      qty: number;
      x: number;
      z: number;
      /** `Loot.ownerEntity` (0 in the state when null). */
      ownerEntity: EntityId | null;
      /** Only the owner character may pick it up until `loot.unprotected` (state `isProtected`). */
      isProtected: boolean;
      mob: EntityId;
      mobTemplateId: string;
    };
    /** The protection ended: anybody may pick the drop up now (state `ownerId` -> 0). */
    'loot.unprotected': { entity: EntityId };
    /**
     * The owner character of a protected drop left the zone (`ownerEntity` null) or entered it
     * again under a new entity (state `ownerId`; review correctness-3).
     */
    'loot.owner_changed': { entity: EntityId; ownerEntity: EntityId | null };
    /** A pickup claimed the drop and requested the inventory mutation. */
    'loot.claimed': { entity: EntityId; by: EntityId; mutationId: number };
    /**
     * The DB committed the pickup. Emitted right BEFORE `loot.removed` (reason `picked_up`) of the
     * same drop. `by` may no longer exist.
     */
    'loot.picked_up': {
      entity: EntityId;
      by: EntityId;
      characterId: string;
      itemId: string;
      qty: number;
    };
    /** Emitted right BEFORE `world.destroyEntity` of the drop (then `entity.destroyed`). */
    'loot.removed': { entity: EntityId; reason: LootRemovalReason };
    /**
     * A pickup that was accepted earlier failed later: on arrival after an approach (rights,
     * range, space) or when the DB refused it (`failed`). To the picker as `loot_rejected`.
     */
    'loot.pickup_failed': { entity: EntityId; lootId: EntityId; reason: LootError };
  }
}
