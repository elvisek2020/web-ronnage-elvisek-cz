import type { EquipSlot } from '@ronnage/content-schema';
import type { ChestSnapshot } from '@ronnage/shared';
import type { EntityId } from '../../core';
import type { CommitFailure, InventoryMutation } from './types';

declare module '../../core/events' {
  interface SimEvents {
    /** `presence.player_entered` gave the player its `Inventory` (from `SpawnPayload.inventory`). */
    'inventory.loaded': { entity: EntityId; characterId: string; revision: number };
    /**
     * A mutation was planned and waits for the DB (server: InventoryService.apply, then
     * `inventory.commit`). Emitted from the command/API that planned it.
     */
    'inventory.mutation_requested': { mutation: InventoryMutation };
    /**
     * The DB committed the mutation and the sim applied it (`applyInventoryOps`). `entity` may no
     * longer exist (left the zone): then nothing was applied in memory but the event still fires
     * (loot removes the drop). `changed` = slot keys whose content changed (occupied or emptied).
     */
    'inventory.committed': {
      mutation: InventoryMutation;
      entity: EntityId;
      applied: boolean;
      revision: number;
      changed: string[];
      currency: number;
      /** M6.5: the chest of `mutation.chest` after the move; absent when nothing was applied. */
      chest?: ChestSnapshot;
    };
    /** The DB refused or failed the mutation; nothing changed (loot releases its claim). */
    'inventory.mutation_failed': { mutation: InventoryMutation; reason: CommitFailure };
    /** An `equip:*` place changed on commit (weapon visuals, stats refresh). */
    'inventory.equipment_changed': { entity: EntityId; slot: EquipSlot; itemId: string | null };
    /** A consumable's effect was applied on commit (`vitals` restored HP/MP). */
    'inventory.item_used': {
      entity: EntityId;
      itemId: string;
      kind: 'restore_hp' | 'restore_mp';
      amount: number;
    };
    /**
     * M4.10 (review correctness-1): a deferred player intent (`DeferredIntent`) ran after the
     * background mutation settled and was refused. Server: `inventory_rejected` like a refused
     * command of the tick report (`type` = the command type, `reason` = `INVENTORY_ERRORS`).
     */
    'inventory.intent_rejected': {
      entity: EntityId;
      type: string;
      payload: unknown;
      reason: string;
    };
    /** V3 (ADR 0097): the steps of the buckles are others than before, by a commit or by a reload; the stats are new already. */
    'inventory.buckles_changed': { entity: EntityId };
    /** `inventory.reload` replaced the view (the server sends a full `inventory`). */
    'inventory.reloaded': { entity: EntityId; revision: number };
  }
}
