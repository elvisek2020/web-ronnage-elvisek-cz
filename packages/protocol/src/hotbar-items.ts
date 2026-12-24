/**
 * M4.10 (protocol v10, docs/milestones/M4.10.md §3.2, ADR 0036): usable items on the action bar.
 * The hotbar entry union of skills.ts includes `HotbarItemEntrySchema`; `HOTBAR_REJECT_REASONS`
 * spreads `HOTBAR_ITEM_REJECT_REASONS`. Kept in its own file so skills.ts changes stay one-liners.
 *
 * FINAL CONTRACT (designer). Shapes are frozen; changes go through the integrator.
 */
import { z } from 'zod';

/** Max length of an item content id (`item.<snake_case>`), like `gm_command give.itemId`. */
export const HOTBAR_ITEM_ID_MAX_LENGTH = 64;

/** An item content id (never the currency id); existence and usability are checked by the server. */
export const HotbarItemRefSchema = z
  .string()
  .max(HOTBAR_ITEM_ID_MAX_LENGTH)
  .regex(/^item\.[a-z0-9]+(?:_[a-z0-9]+)*$/, 'must be an item id like "item.some_name"');

/**
 * Hotbar entry `{type: 'item', id}` (M4.10): an item TEMPLATE (not an instance). Only items with a
 * `use` effect (consumables such as draughts and tonics) are accepted by the server
 * (`hotbar_rejected not_usable` otherwise, unknown id → `invalid`). The entry stays on the bar when
 * the bag holds none of it (the client greys the slot out). Pressing the slot = `item_use` of the
 * first bag stack of that template (lowest `bag:<n>`), resolved by the client from its inventory.
 */
export const HotbarItemEntrySchema = z.strictObject({
  type: z.literal('item'),
  id: HotbarItemRefSchema,
});
export type HotbarItemEntry = z.output<typeof HotbarItemEntrySchema>;

/**
 * M4.18 (docs/milestones/M4.18.md §8.3, ADR 0072): „the best draught of this kind I may drink and carry“. The client
 * resolves it from its bag (`bestDraught` of @ronnage/shared) and uses it with an ordinary `item_use`; with none in the
 * bag the slot is greyed. Items take part through their content field `draught`.
 */
export const HOTBAR_DRAUGHT_KINDS = ['healing', 'mana'] as const;
export type HotbarDraughtKind = (typeof HOTBAR_DRAUGHT_KINDS)[number];
export const HotbarDraughtEntrySchema = z.strictObject({
  type: z.literal('draught'),
  id: z.enum(HOTBAR_DRAUGHT_KINDS),
});
export type HotbarDraughtEntry = z.output<typeof HotbarDraughtEntrySchema>;

/**
 * Extra `HOTBAR_REJECT_REASONS`:
 * - `not_usable` (M4.10): the item exists but has no `use` effect (equipment, materials).
 * - `basic_action` (M4.18): attack and sit have their own buttons and cannot be put on the bar any more; one that
 *   lies on an older bar may still be moved to another slot (`applyHotbarSet`).
 */
export const HOTBAR_ITEM_REJECT_REASONS = {
  not_usable: { i18nKey: 'error.hotbar_not_usable' },
  basic_action: { i18nKey: 'error.hotbar_basic_action' },
} as const satisfies Record<string, { i18nKey: string }>;
