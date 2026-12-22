import type { InventoryItem } from '@ronnage/shared';
import { defineComponent } from '../../core';

/**
 * The in-memory view of a player's inventory (M5): a copy of the DB state at `revision`, changed
 * only by `inventory.commit` / `inventory.reload` (never optimistically). Owned by `inventory`.
 */
export interface Inventory {
  characterId: string;
  revision: number;
  currency: number;
  /** Occupied places keyed by slot key (`bag:3`, `equip:head`). */
  items: Record<string, InventoryItem>;
}
export const Inventory = defineComponent<Inventory>('inventory.inventory');

/** Present while a mutation of the entity waits for its commit (one at a time). */
export interface PendingMutation {
  mutationId: number;
}
export const PendingMutation = defineComponent<PendingMutation>('inventory.pending');

/** When the next consumable may be used (`balance.inventory.use_cooldown_s`). */
export interface UseCooldown {
  readyAtMs: number;
}
export const UseCooldown = defineComponent<UseCooldown>('inventory.use_cooldown');
