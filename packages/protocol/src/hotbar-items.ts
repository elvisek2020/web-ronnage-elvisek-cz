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
 * Extra `HOTBAR_REJECT_REASONS` of M4.10:
 * - `not_usable`: the item exists but has no `use` effect (equipment, materials).
 */
export const HOTBAR_ITEM_REJECT_REASONS = {
  not_usable: { i18nKey: 'error.hotbar_not_usable' },
} as const satisfies Record<string, { i18nKey: string }>;
