/**
 * `inventory` (M5, ADR 0027, docs/modules/inventory.md): the in-memory view of each player's bag,
 * paper doll and money, the planning of every change (equip, unequip, move, destroy, use, loot
 * pickups through `loot`, GM grants) and its application once the server's InventoryService
 * committed it to the database (`inventory.commit`). The sim never changes an inventory before the
 * DB did (no optimistic state): one pending mutation per character.
 */
import { BalanceSchema, ClassSchema, ItemSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import './events';
import {
  commitCommand,
  destroyCommand,
  equipCommand,
  grantCommand,
  moveCommand,
  reloadCommand,
  unequipCommand,
  useCommand,
} from './commands';
import { DeferredIntent, Inventory, PendingMutation, UseCooldown } from './components';
import { resumeDeferredSystem } from './deferred';
import { subscribeInventory } from './subscriptions';

export { DeferredIntent, Inventory, PendingMutation, UseCooldown } from './components';
export {
  deferBehindBackground,
  equippedItemOf,
  hasDeferredIntent,
  inventoryOf,
  inventorySnapshotOf,
  isBackgroundPending,
  isInventoryBusy,
  pendingMutations,
  planGrant,
  planGrantOn,
  registerDeferrable,
  requestMutation,
  useCooldownLeftMs,
  type InventoryDraft,
} from './api';
export { registerUseGate, type UseGate } from './use-gate'; // PV1
export { applyOptionsOf, changedSlots, chestPlacesOf, itemsBySlot } from './rules'; // M6.5: for `chest`
export {
  bagCountOf,
  planExchange,
  planExchangeOn,
  type ExchangePlan,
  type ItemAmount,
} from './exchange';
export {
  COMMIT_FAILURES,
  INVENTORY_COMMANDS,
  INVENTORY_ERRORS,
  type BuckleStep,
  type ChestMutation,
  type CommitFailure,
  type CommitPayload,
  type DestroyPayload,
  type EquipPayload,
  type GrantPayload,
  type InventoryError,
  type InventoryMutation,
  type InventoryMutationReason,
  type InventorySnapshotPayload,
  type MovePayload,
  type MutationDraft,
  type QuestCompletion,
  type ReloadPayload,
  type ShopMutation,
  type UnequipPayload,
  type UsePayload,
} from './types';

export const inventoryModule: GameModule = {
  id: 'inventory',
  dependsOn: ['presence', 'vitals', 'progression'],
  contentSchemas: {
    items: z.record(z.string(), ItemSchema),
    classes: z.record(z.string(), ClassSchema),
    balance: z.looseObject({
      inventory: BalanceSchema.shape.inventory,
      currency: BalanceSchema.shape.currency,
      chest: BalanceSchema.shape.chest,
    }),
  },
  components: [Inventory, PendingMutation, UseCooldown, DeferredIntent],
  commands: [
    equipCommand,
    unequipCommand,
    moveCommand,
    destroyCommand,
    useCommand,
    grantCommand,
    commitCommand,
    reloadCommand,
  ],
  systems: [resumeDeferredSystem],
  subscribe: subscribeInventory,
};
