import { defineComponent, type EntityId } from '../../core';

/**
 * A ground drop (M5). The entity also has `spatial.position` + `spatial.in_zone` (AOI picks it up
 * like any positioned entity). Never persisted: drops are lost on a server restart (ADR 0028).
 */
export interface Loot {
  /** Item content id, or `balance.currency.id` for money. */
  itemId: string;
  qty: number;
  /** Character that may pick it up during the protection; null = anybody from the start. */
  ownerCharacterId: string | null;
  /**
   * The owner character's current entity (state `ownerId`); null when no owner or the owner is not
   * in the zone. Follows the owner's leave / re-entry while protected (`loot.owner_changed`).
   */
  ownerEntity: EntityId | null;
  /** Until then only the owner may pick it up (`clock.nowMs` based). */
  protectUntilMs: number;
  /** `loot.unprotected` was emitted (once; always true for drops without an owner). */
  protectionEnded: boolean;
  /** `loot.expire` removes the drop at this time. */
  despawnAtMs: number;
  /** Killed mob template (metrics, journal). */
  mobTemplateId: string;
  /** Pending pickup mutation; null = free. */
  claimMutationId: number | null;
  /**
   * M4.10: the pending claim came from the automatic pickup (`loot.auto_pickup`); carried into
   * `loot.picked_up.auto`. False while unclaimed (reset when a claim is released).
   */
  claimAuto: boolean;
  /** M4.10: `loot.expiring` was emitted (once, `balance.loot.expiry_warning_s` before despawn). */
  expiryWarned: boolean;
  /** D1: a thing given by turns in a bond; the others hear who has it (`loot.picked_up.shared`). Never money. */
  shared?: true;
  /** `clock.tick` of the drop (eviction order: oldest first, then entity id). */
  droppedTick: number;
}
export const Loot = defineComponent<Loot>('loot.loot');

/**
 * Damage taken by a mob from players since it was last at full health (loot rights, ADR 0028):
 * per character id, total damage and the tick it reached that total (ties: earlier wins).
 */
export interface DamageTally {
  byCharacter: Record<
    string,
    {
      damage: number;
      reachedTick: number;
      entity: EntityId;
      /** M4.19: a bot of the server; kept here because it may be gone when the mob dies. */
      bot?: boolean;
    }
  >;
}
export const DamageTally = defineComponent<DamageTally>('loot.damage_tally');

/** A player walking to a drop to pick it up on arrival (cancelled by any own move/attack). */
export interface LootApproach {
  lootId: EntityId;
  seq: number;
}
export const LootApproach = defineComponent<LootApproach>('loot.approach');

/**
 * M4.10 (ADR 0035, docs/milestones/M4.10.md §4.1): the automatic pickup preference of a player
 * (`loot.set_auto`). ABSENT = on (a character that never sent `set_auto_loot` picks up
 * automatically). Lives on the player entity; never persisted (the client sends its setting after
 * every `self`). Survives a reconnection (same entity), a takeover keeps it until the new page sends
 * its own value.
 */
export interface AutoLoot {
  on: boolean;
}
export const AutoLoot = defineComponent<AutoLoot>('loot.auto_loot');

/**
 * M4.10 (ADR 0035 §7, review correctness-1): a manual pickup (`loot.pickup` / `loot.pickup_nearest`)
 * that arrived while only the automatic pickup's background mutation was pending. At most one per
 * player; `loot.auto_pickup` runs it first as soon as no mutation is pending (before any automatic
 * claim) and reports a refusal as `loot.pickup_failed`.
 */
export interface LootDeferred {
  /** `loot.pickup` or `loot.pickup_nearest`. */
  type: string;
  /** The original command payload (validated again when it runs). */
  payload: unknown;
}
export const LootDeferred = defineComponent<LootDeferred>('loot.deferred');
