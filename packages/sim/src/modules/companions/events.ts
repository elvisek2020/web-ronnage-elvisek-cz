import type { EntityId } from '../../core';
import type { CompanionChange, CompanionFood, CompanionOrderName, CompanionsError } from './types';

declare module '../../core/events' {
  interface SimEvents {
    /** D2: the mood of the companion of `owner` is another one, or an order changed nothing: ask `companionOf` again. */
    'companions.changed': {
      owner: EntityId;
      reason?: CompanionChange;
      /** With `on_foot`: no journey of his friend was the reason, he did not get through (metric). */
      lost?: true;
    };
    /** A pebble flies from him to `target`, which is staggered now. */
    'companions.pebble': { owner: EntityId; entity: EntityId; target: EntityId };
    /** K1: he threw something to eat, and his friend has `amount` more health. */
    'companions.food': { owner: EntityId; entity: EntityId; kind: CompanionFood; amount: number };
    /** A drop his friend could not reach went into the bag of the friend. */
    'companions.brought': { owner: EntityId; loot: EntityId };
    /** The ONLY source of `companion_rejected`: exactly one per refused order. */
    'companions.rejected': {
      owner: EntityId;
      order: CompanionOrderName;
      reason: CompanionsError;
    };
  }
}
