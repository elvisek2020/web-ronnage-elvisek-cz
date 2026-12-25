import type { ContentBundle } from '@ronnage/content-schema';
import {
  HOTBAR_ACTIONS,
  HOTBAR_REJECT_REASONS,
  type HotbarAction,
  type HotbarEntry,
  type HotbarMessage,
  type HotbarRejectedMessage,
  type HotbarRejectReason,
  type HotbarSetMessage,
} from '@ronnage/protocol';
import { defaultBar, FIRST_SKILLS } from '@ronnage/shared';
import { draughtOfRef, type HotbarRow, type StoredHotbar } from '../../characters/hotbars';

/**
 * M7 (ADR 0032, docs/milestones/M7.md §8.3): the rules of the server-side action bar, pure. `ZoneBar` keeps the
 * bars of the characters, stores them and answers the player. The sim knows nothing of it.
 */

/** A whole bar: exactly `balance.skills.hotbar_slots` entries (null = empty slot). */
export type Hotbar = (HotbarEntry | null)[];

/** M4.10 (ADR 0036): `items` decides which item templates may sit on the bar. */
type HotbarContent = Pick<ContentBundle, 'classes' | 'skills' | 'balance' | 'items'>;

/** Slots of a bar (`balance.skills.hotbar_slots`). */
export function hotbarSlotCount(content: HotbarContent): number {
  return content.balance.skills.hotbar_slots;
}

/** Skill ids of the class that exist in the content (class order; unknown class = none). */
function classSkillsOf(classId: string, content: HotbarContent): string[] {
  if (!Object.hasOwn(content.classes, classId)) return [];
  return (content.classes[classId]?.skills ?? []).filter((id) => Object.hasOwn(content.skills, id));
}

/** True when `skillId` exists and is in the class's `skills` (level is not checked: ADR 0032 §4). */
export function isClassSkill(classId: string, skillId: string, content: HotbarContent): boolean {
  return classSkillsOf(classId, content).includes(skillId);
}

/**
 * The default bar (ADR 0072, docs/milestones/M4.18.md §8.4): the class's first skills in book order (also those not learned
 * yet) on slots 1–5, slot 6 empty, the best healing draught on 7, the best mana draught on 8, the rest empty; further
 * skills fill what is left once they are in `known` (R2.1). Attack and sit have their own buttons. The client computes the same one from its catalog
 * (`defaultHotbar` in `apps/client/src/skills/catalog.ts`) until the server's bar arrives; both use `defaultBar`.
 */
export function defaultHotbar(
  classId: string,
  content: HotbarContent,
  known: readonly string[] = [],
): Hotbar {
  return defaultBar(classSkillsOf(classId, content), hotbarSlotCount(content), known);
}

/** A bar and how many skills of the class list it was offered. */
export interface OfferedBar {
  readonly slots: Hotbar;
  readonly offered: number;
}

/**
 * R2.1: puts the skills of the class behind `offered` on the first free places, in the order of the class list and as far as
 * they are `known`. One that already lies there counts as offered. Without a free place it stops: the rest waits for the next
 * time. So each comes once, and one the player takes off never comes back. The input is not modified.
 */
export function offerSkills(
  bar: OfferedBar,
  classId: string,
  content: HotbarContent,
  known: readonly string[],
): OfferedBar {
  const skills = classSkillsOf(classId, content);
  const slots = [...bar.slots];
  let { offered } = bar;
  for (; offered < skills.length; offered++) {
    const id = skills[offered];
    if (id === undefined || !known.includes(id)) break;
    if (slots.some((entry) => entry?.type === 'skill' && entry.id === id)) continue;
    const free = slots.indexOf(null);
    if (free < 0) break;
    slots[free] = { type: 'skill', id };
  }
  return { slots, offered };
}

/**
 * R2.1: how many skills a stored bar was really offered. A bar with fewer rows than places was written by the server before
 * R2.1, which knows neither the second page nor the new skills and stores every one of them as an empty slot. After a rollback to
 * it they are offered once more. (Every save since writes a row for every place.)
 */
export function offeredOf({ rows, offered }: StoredHotbar, content: HotbarContent): number {
  return rows.length < hotbarSlotCount(content) ? Math.min(offered, FIRST_SKILLS) : offered;
}

/**
 * M4.10 (ADR 0036 §2): true when `itemId` exists in the content and has a `use` effect (consumables
 * such as draughts and tonics). Equipment and materials are not usable.
 */
export function isUsableItem(itemId: string, content: Pick<ContentBundle, 'items'>): boolean {
  if (!Object.hasOwn(content.items, itemId)) return false;
  return content.items[itemId]?.use !== undefined;
}

function isHotbarAction(ref: string): ref is HotbarAction {
  return (HOTBAR_ACTIONS as readonly string[]).includes(ref);
}

/**
 * Stored rows -> the bar the client gets (ADR 0032 §2, §6): no rows = the default bar; otherwise
 * slots 0..n−1 from the rows, where a missing row, an `empty` row, an unknown action, a skill the
 * class no longer has (or that no longer exists) or (M4.10) an item that no longer exists or is no
 * longer usable is an empty slot; rows at slot ≥ n are ignored (the bar shrank in the content).
 * Works for any `balance.skills.hotbar_slots`. Never throws.
 */
export function resolveHotbar(
  rows: readonly HotbarRow[],
  classId: string,
  content: HotbarContent,
  known: readonly string[] = [],
): Hotbar {
  if (rows.length === 0) return defaultHotbar(classId, content, known);
  const slots = hotbarSlotCount(content);
  const bar: Hotbar = Array.from({ length: slots }, () => null);
  for (const row of rows) {
    if (!Number.isInteger(row.slot) || row.slot < 0 || row.slot >= slots) continue;
    const draught = row.type === 'action' ? draughtOfRef(row.ref) : undefined;
    if (draught) {
      bar[row.slot] = { type: 'draught', id: draught };
      continue;
    }
    if (row.type === 'action' && isHotbarAction(row.ref)) {
      bar[row.slot] = { type: 'action', id: row.ref };
    } else if (row.type === 'skill' && isClassSkill(classId, row.ref, content)) {
      bar[row.slot] = { type: 'skill', id: row.ref };
    } else if (row.type === 'item' && isUsableItem(row.ref, content)) {
      bar[row.slot] = { type: 'item', id: row.ref };
    }
  }
  return bar;
}

export type HotbarSetResult =
  { ok: true; slots: Hotbar } | { ok: false; reason: HotbarRejectReason };

/**
 * Applies a validated `hotbar_set` to the current bar: `slot_out_of_range` when slot ≥ the bar
 * length (the protocol allows up to 19), `not_class_skill` for a skill that does not exist or is not
 * in the class's `skills`; M4.10 (ADR 0036): `invalid` for an item id the content does not know,
 * `not_usable` for an item without a `use` effect; otherwise a new bar (the input is not modified).
 * The same entry may sit in several slots. The item is not required to be in the bag (the slot
 * stays and the client greys it out at 0).
 */
export function applyHotbarSet(
  current: readonly (HotbarEntry | null)[],
  message: HotbarSetMessage,
  classId: string,
  content: HotbarContent,
): HotbarSetResult {
  if (message.slot >= current.length) return { ok: false, reason: 'slot_out_of_range' };
  const { entry } = message;
  // M4.18: attack and sit have their own buttons; one on an older bar may only change its slot.
  if (entry?.type === 'action' && !current.some((s) => s?.type === 'action' && s.id === entry.id)) {
    return { ok: false, reason: 'basic_action' };
  }
  if (entry?.type === 'skill' && !isClassSkill(classId, entry.id, content)) {
    return { ok: false, reason: 'not_class_skill' };
  }
  if (entry?.type === 'item') {
    if (!Object.hasOwn(content.items, entry.id)) return { ok: false, reason: 'invalid' };
    if (!isUsableItem(entry.id, content)) return { ok: false, reason: 'not_usable' };
  }
  const slots: Hotbar = current.map((slot) => (slot === null ? null : { ...slot }));
  slots[message.slot] = entry === null ? null : { ...entry };
  return { ok: true, slots };
}

/** `hotbar {slots}` (copied, so later changes of the binding's bar never leak into a sent message). */
export function hotbarMessageOf(slots: readonly (HotbarEntry | null)[]): HotbarMessage {
  return { slots: slots.map((slot) => (slot === null ? null : { ...slot })) };
}

/** `hotbar_rejected {slot, reason, i18nKey}`. */
export function hotbarRejectedMessage(
  slot: number,
  reason: HotbarRejectReason,
): HotbarRejectedMessage {
  return { slot, reason, i18nKey: HOTBAR_REJECT_REASONS[reason].i18nKey };
}
