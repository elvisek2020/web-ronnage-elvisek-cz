import type { BuckleSteps, InventoryItem } from '@ronnage/shared';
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
  /** V3 (ADR 0097): steps of the buckles at the same `revision`; absent = none. Only the module `buckles` asks for a change. */
  buckles?: BuckleSteps | undefined;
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

/**
 * M4.10 (ADR 0035 §7, review correctness-1): a player inventory command (equip, unequip, move,
 * destroy, use) that arrived while only a BACKGROUND mutation (automatic loot pickup) was pending.
 * At most one per entity; `inventory.resume_deferred` runs it as soon as no mutation is pending
 * (before `loot.auto_pickup` may claim again) and reports a refusal as `inventory.intent_rejected`.
 */
export interface DeferredIntent {
  /** The command type (`inventory.use` …). */
  type: string;
  /** The original command payload (validated again when it runs). */
  payload: unknown;
  /** `clock.tick` when it was deferred (diagnostics, tests). */
  sinceTick: number;
}
export const DeferredIntent = defineComponent<DeferredIntent>('inventory.deferred_intent');
