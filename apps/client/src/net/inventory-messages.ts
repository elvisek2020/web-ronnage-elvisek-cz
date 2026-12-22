/**
 * M5 (docs/milestones/M5.md §3.3): shape checks of the inventory and loot owner messages
 * (`inventory`, `inventory_delta`, `inventory_rejected`, `loot_rejected`). The server is trusted,
 * but a malformed message must never crash the client or poison the inventory view. Texts of the
 * rejections always come from the protocol tables, never from the wire (only the M4.9 marker
 * `SIT_STAND_FIRST_I18N_KEY` of a loot `out_of_range` refusal is kept); unknown reasons fall back
 * to `invalid` (inventory) / `failed` (loot).
 */
import {
  BAG_SLOT_PATTERN,
  EQUIP_SLOT_PATTERN,
  INVENTORY_LIMITS,
  INVENTORY_REASONS,
  INVENTORY_REJECT_REASONS,
  LOOT_REJECT_REASONS,
  SIT_STAND_FIRST_I18N_KEY,
  type InventoryAction,
  type InventoryDeltaMessage,
  type InventoryItemView,
  type InventoryMessage,
  type InventoryReason,
  type InventoryRejectReason,
  type InventoryRejectedMessage,
  type LootRejectReason,
  type LootRejectedMessage,
} from '@ronnage/protocol';

/** Most item entries read from one message (bag + paper doll, generous). */
export const MAX_INVENTORY_ITEMS = INVENTORY_LIMITS.maxBagSlots + 16;
/** Most `gained` entries read from one delta. */
export const MAX_GAINED_ENTRIES = 32;
/** Longest content id accepted from the wire. */
const MAX_ID_LENGTH = 64;
/** Most params of a rejection. */
const MAX_PARAMS = 8;

const INVENTORY_ACTIONS: readonly InventoryAction[] = [
  'equip',
  'unequip',
  'move',
  'destroy',
  'use',
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;
const isQty = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 1;
const isId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_LENGTH;

/** `bag:<n>` or `equip:<slot>`. */
export function isSlotKey(value: unknown): value is string {
  return (
    typeof value === 'string' && (BAG_SLOT_PATTERN.test(value) || EQUIP_SLOT_PATTERN.test(value))
  );
}

function toItem(value: unknown): InventoryItemView | null {
  if (!isRecord(value)) return null;
  const { slot, instanceId, itemId, qty } = value;
  if (!isSlotKey(slot) || !isId(instanceId) || !isId(itemId) || !isQty(qty)) return null;
  return { slot, instanceId, itemId, qty };
}

/** Valid entries of an item list, at most one per slot (the last one wins), capped. */
function toItems(value: unknown): InventoryItemView[] | null {
  if (!Array.isArray(value)) return null;
  const bySlot = new Map<string, InventoryItemView>();
  for (const raw of value.slice(0, MAX_INVENTORY_ITEMS)) {
    const item = toItem(raw);
    if (item) bySlot.set(item.slot, item);
  }
  return [...bySlot.values()];
}

export function toInventory(value: unknown): InventoryMessage | null {
  if (!isRecord(value)) return null;
  const { revision, bagSlots, currency } = value;
  if (!isCount(revision) || !isCount(currency)) return null;
  if (!isCount(bagSlots) || bagSlots < 1 || bagSlots > INVENTORY_LIMITS.maxBagSlots) return null;
  const items = toItems(value.items);
  if (!items) return null;
  return { revision, bagSlots, currency, items };
}

function toGained(value: unknown): Array<{ itemId: string; qty: number }> | undefined {
  if (!Array.isArray(value)) return undefined;
  const gained: Array<{ itemId: string; qty: number }> = [];
  for (const raw of value.slice(0, MAX_GAINED_ENTRIES)) {
    if (isRecord(raw) && isId(raw.itemId) && isQty(raw.qty)) {
      gained.push({ itemId: raw.itemId, qty: raw.qty });
    }
  }
  return gained;
}

export function toInventoryDelta(value: unknown): InventoryDeltaMessage | null {
  if (!isRecord(value)) return null;
  const { revision, reason, currency } = value;
  if (!isCount(revision)) return null;
  if (typeof reason !== 'string' || !(INVENTORY_REASONS as readonly string[]).includes(reason)) {
    return null;
  }
  const upserted = toItems(value.upserted);
  if (!upserted || !Array.isArray(value.removed)) return null;
  const removed = value.removed
    .slice(0, MAX_INVENTORY_ITEMS)
    .filter((slot): slot is string => isSlotKey(slot));
  if (currency !== undefined && !isCount(currency)) return null;
  const gained = toGained(value.gained);
  return {
    revision,
    reason: reason as InventoryReason,
    upserted,
    removed,
    ...(currency !== undefined ? { currency } : {}),
    ...(gained && gained.length > 0 ? { gained } : {}),
  };
}

function toParams(value: unknown): Record<string, string | number> | undefined {
  if (!isRecord(value)) return undefined;
  const params: Record<string, string | number> = {};
  let count = 0;
  for (const [key, raw] of Object.entries(value)) {
    if (count >= MAX_PARAMS) break;
    if (!/^[a-z][a-zA-Z0-9]{0,31}$/.test(key)) continue;
    if (typeof raw === 'number' && Number.isFinite(raw)) params[key] = raw;
    else if (typeof raw === 'string' && raw.length <= MAX_ID_LENGTH) params[key] = raw;
    else continue;
    count += 1;
  }
  return count > 0 ? params : undefined;
}

export function toInventoryRejected(value: unknown): InventoryRejectedMessage | null {
  if (!isRecord(value)) return null;
  const { action, reason } = value;
  if (typeof action !== 'string' || !(INVENTORY_ACTIONS as readonly string[]).includes(action)) {
    return null;
  }
  const known: InventoryRejectReason =
    typeof reason === 'string' && Object.hasOwn(INVENTORY_REJECT_REASONS, reason)
      ? (reason as InventoryRejectReason)
      : 'invalid';
  const params = toParams(value.params);
  return {
    action: action as InventoryAction,
    reason: known,
    i18nKey: INVENTORY_REJECT_REASONS[known].i18nKey,
    ...(params ? { params } : {}),
  };
}

export function toLootRejected(value: unknown): LootRejectedMessage | null {
  if (!isRecord(value)) return null;
  const { lootId, reason, i18nKey } = value;
  if (lootId !== null && !isCount(lootId)) return null;
  const known: LootRejectReason =
    typeof reason === 'string' && Object.hasOwn(LOOT_REJECT_REASONS, reason)
      ? (reason as LootRejectReason)
      : 'failed';
  // M4.9: a seated picker out of pickup range keeps the "stand up first" marker key.
  const standFirst = known === 'out_of_range' && i18nKey === SIT_STAND_FIRST_I18N_KEY;
  const message: LootRejectedMessage = {
    lootId,
    reason: known,
    i18nKey: standFirst ? SIT_STAND_FIRST_I18N_KEY : LOOT_REJECT_REASONS[known].i18nKey,
  };
  // M4.10 (protocol v10): the automatic pickup's quiet refusal.
  if (value.auto === true) message.auto = true;
  return message;
}
