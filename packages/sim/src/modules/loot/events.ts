import type { EntityId } from '../../core';
import type { LootError, LootRemovalReason } from './types';

declare module '../../core/events' {
  interface SimEvents {
    /**
     * M6 (for the kill credit of M6.1): who wounded a killed mob how much. Emitted for every
     * `spawn.mob_killed`, also of a mob without a drop table, BEFORE its drops (`dropLoot` deletes
     * the damage tally). `shares`: effective damage of each character divided by their sum
     * (adds up to 1), ascending by character id; empty without a tally. `killer` = the entity that
     * dealt the last blow, null when unknown.
     */
    'loot.kill_shares': {
      mob: EntityId;
      templateId: string;
      x: number;
      z: number;
      killer: EntityId | null;
      shares: Array<{ characterId: string; share: number }>;
    };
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
    /**
     * A pickup claimed the drop and requested the inventory mutation. M4.10: `auto` true when the
     * automatic pickup (`loot.auto_pickup`) claimed it.
     */
    'loot.claimed': {
      entity: EntityId;
      by: EntityId;
      mutationId: number;
      auto?: boolean;
      /** D2: a helper of `by` stands beside the drop (`registerHelper`), out of the reach of `by`. */
      helper?: EntityId;
    };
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
      /** M4.10: the claim came from the automatic pickup (metric `mode`). */
      auto?: boolean;
      /** D1: a thing given by turns, picked up by its owner or by another one of his bond. */
      shared?: true;
    };
    /**
     * M4.10 (ADR 0035 §4): the drop entered its last `balance.loot.expiry_warning_s` seconds
     * (emitted once by `loot.expire`, also for a claimed drop). Server: `LootState.expiring = true`.
     */
    'loot.expiring': { entity: EntityId };
    /** Emitted right BEFORE `world.destroyEntity` of the drop (then `entity.destroyed`). */
    'loot.removed': { entity: EntityId; reason: LootRemovalReason };
    /**
     * A pickup that was accepted earlier failed later: on arrival after an approach (rights,
     * range, space) or when the DB refused it (`failed`). To the picker as `loot_rejected`.
     */
    'loot.pickup_failed': {
      entity: EntityId;
      /** M4.10: null for a deferred `loot.pickup_nearest` refused when it ran (`nothing_nearby` …). */
      lootId: EntityId | null;
      reason: LootError;
      /**
       * M4.10: emitted for the automatic pickup: `inventory_full` (does not fit), `failed` (the DB
       * refused or failed an automatic claim; the drop is not claimed automatically again by this
       * player, review security-1) or `claimed` (somebody else's transaction took it), each at most
       * once per drop and character. Server: `loot_rejected {…, auto: true}` (a quiet line).
       */
      auto?: boolean;
    };
  }
}
