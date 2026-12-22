/**
 * M7 (ADR 0032, docs/milestones/M7.md §8.3): the stored action bar of a character. The room's
 * hotbar service (rooms/hotbar.ts) turns rows into slots; repositories store whole bars.
 */
import { SKILL_PROTOCOL_LIMITS, type HotbarEntry } from '@ronnage/protocol';

/**
 * Kinds of stored rows (`empty` = a slot the player cleared on purpose). Mirrors the DB check.
 * M4.10 (ADR 0036): `item` = a usable item template.
 */
export type HotbarRowType = 'action' | 'skill' | 'empty' | 'item';

/**
 * One stored slot: `ref` = `attack`/`sit` for actions, the skill id for skills, the item id for
 * items (M4.10), '' for empty.
 */
export interface HotbarRow {
  /** 0-based slot (slot 0 = key 1), 0–11. */
  slot: number;
  type: HotbarRowType;
  ref: string;
}

/** Slots of a whole bar (index = slot, null = empty). */
export type HotbarSlots = readonly (HotbarEntry | null)[];

/**
 * Storage of character action bars (table `character_hotbar`). No rows = the default bar (never
 * written). `save` replaces the whole bar in one transaction (delete + insert of every slot, null
 * slots as `empty` rows), so "default" and "cleared" stay distinguishable and a reader never sees
 * a half-written bar.
 */
export interface HotbarRepository {
  /** Stored rows of the character, ascending by slot (empty = default bar). */
  load(characterId: string): Promise<HotbarRow[]>;
  /** Replaces the stored bar with these slots (1–12 slots; throws on more). */
  save(characterId: string, slots: HotbarSlots): Promise<void>;
}

/**
 * The rows `save` writes for a bar: one per slot, nulls as `{type: 'empty', ref: ''}`. Throws for
 * an empty bar or more than `SKILL_PROTOCOL_LIMITS.maxHotbarSlots` slots (the DB check allows
 * 0–11). Pure; shared by the pg and the memory repository.
 */
export function hotbarRowsOf(slots: HotbarSlots): HotbarRow[] {
  if (slots.length === 0 || slots.length > SKILL_PROTOCOL_LIMITS.maxHotbarSlots) {
    throw new Error(`a hotbar has 1-${SKILL_PROTOCOL_LIMITS.maxHotbarSlots} slots`);
  }
  return slots.map((entry, slot) =>
    entry === null ? { slot, type: 'empty', ref: '' } : { slot, type: entry.type, ref: entry.id },
  );
}
