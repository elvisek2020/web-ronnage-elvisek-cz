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
  /** `clock.tick` of the drop (eviction order: oldest first, then entity id). */
  droppedTick: number;
}
export const Loot = defineComponent<Loot>('loot.loot');

/**
 * Damage taken by a mob from players since it was last at full health (loot rights, ADR 0028):
 * per character id, total damage and the tick it reached that total (ties: earlier wins).
 */
export interface DamageTally {
  byCharacter: Record<string, { damage: number; reachedTick: number; entity: EntityId }>;
}
export const DamageTally = defineComponent<DamageTally>('loot.damage_tally');

/** A player walking to a drop to pick it up on arrival (cancelled by any own move/attack). */
export interface LootApproach {
  lootId: EntityId;
  seq: number;
}
export const LootApproach = defineComponent<LootApproach>('loot.approach');
