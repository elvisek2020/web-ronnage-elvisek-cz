/**
 * M7 (ADR 0032, docs/milestones/M7.md §8.3): the stored action bar of a character. The room's
 * hotbar service (rooms/hotbar.ts) turns rows into slots; repositories store whole bars.
 */
import {
  HOTBAR_DRAUGHT_KINDS,
  SKILL_PROTOCOL_LIMITS,
  type HotbarDraughtKind,
  type HotbarEntry,
} from '@ronnage/protocol';
import { FIRST_SKILLS } from '@ronnage/shared';

/**
 * Kinds of stored rows (`empty` = a slot the player cleared on purpose). Mirrors the DB check.
 * M4.10 (ADR 0036): `item` = a usable item template.
 */
export type HotbarRowType = 'action' | 'skill' | 'empty' | 'item';

/**
 * One stored slot: `ref` = `attack`/`sit` (M4.18: or `draught_healing`/`draught_mana`) for actions, the skill id for skills, the item id for
 * items (M4.10), '' for empty.
 */
export interface HotbarRow {
  /** 0-based slot = page × 10 + key (slot 0 = key 1), 0–19. */
  slot: number;
  type: HotbarRowType;
  ref: string;
}

/** M4.18: „the best draught“ is stored as type `action` (the CHECK of the table knows no other word) with this ref. */
const DRAUGHT_REF_PREFIX = 'draught_';
/** The kind of draught a stored `action` row means, undefined for attack, sit and anything unknown. */
export const draughtOfRef = (ref: string): HotbarDraughtKind | undefined =>
  HOTBAR_DRAUGHT_KINDS.find((kind) => ref === `${DRAUGHT_REF_PREFIX}${kind}`);

const rowOf = (entry: HotbarEntry | null): Pick<HotbarRow, 'type' | 'ref'> => {
  if (entry === null) return { type: 'empty', ref: '' };
  if (entry.type === 'draught') return { type: 'action', ref: `${DRAUGHT_REF_PREFIX}${entry.id}` };
  return { type: entry.type, ref: entry.id };
};

/** Slots of a whole bar (index = slot, null = empty). */
export type HotbarSlots = readonly (HotbarEntry | null)[];

/** What is stored of a bar. */
export interface StoredHotbar {
  /** Ascending by slot; none = the default bar. */
  rows: HotbarRow[];
  /** `character.skills_offered` (R2.1): how many skills of the class list this bar was offered. */
  offered: number;
}
/** Of a character whose bar was never stored. */
export const DEFAULT_STORED_HOTBAR: Readonly<StoredHotbar> = { rows: [], offered: FIRST_SKILLS };

/**
 * Storage of character action bars (table `character_hotbar`, `character.skills_offered`). No rows = the default bar
 * (never written). `save` replaces the whole bar in one transaction (delete + insert of every slot, null
 * slots as `empty` rows), so "default" and "cleared" stay distinguishable and a reader never sees
 * a half-written bar. The number of offered skills travels with the bar: a skill is on it once or never again.
 */
export interface HotbarRepository {
  load(characterId: string): Promise<StoredHotbar>;
  /** Replaces the stored bar with these slots (1–20 slots; throws on more). */
  save(characterId: string, slots: HotbarSlots, offered: number): Promise<void>;
}

/**
 * The rows `save` writes for a bar: one per slot, nulls as `{type: 'empty', ref: ''}`. Throws for
 * an empty bar or more than `SKILL_PROTOCOL_LIMITS.maxHotbarSlots` slots (the DB check allows
 * 0–19). Pure; shared by the pg and the memory repository.
 */
export function hotbarRowsOf(slots: HotbarSlots): HotbarRow[] {
  if (slots.length === 0 || slots.length > SKILL_PROTOCOL_LIMITS.maxHotbarSlots) {
    throw new Error(`a hotbar has 1-${SKILL_PROTOCOL_LIMITS.maxHotbarSlots} slots`);
  }
  return slots.map((entry, slot) => ({ slot, ...rowOf(entry) }));
}
