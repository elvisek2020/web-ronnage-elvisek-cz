/**
 * M6.5 (ADR 0083, docs/modules/client-chest.md): shape checks of the messages of the chests. The server is trusted, but a
 * malformed message must never crash the client. Texts of the refusals come from the protocol table only.
 */
import {
  CHEST_ACTIONS,
  CHEST_KINDS,
  CHEST_LIMITS,
  CHEST_REJECT_REASONS,
  CHEST_SLOT_PATTERN,
  NPC_LIMITS,
  type ChestAction,
  type ChestDeltaMessage,
  type ChestKind,
  type ChestOpenMessage,
  type ChestRejectReason,
  type ChestRejectedMessage,
  type ChestSide,
  type InventoryItemView,
} from '@ronnage/protocol';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;
const isId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= NPC_LIMITS.maxIdLength;
const isSlot = (value: unknown): value is string =>
  typeof value === 'string' && CHEST_SLOT_PATTERN.test(value);
const isOneOf = <T extends string>(all: readonly T[], value: unknown): value is T =>
  (all as readonly unknown[]).includes(value);

/** Valid things, one per place (the last one wins). */
function toItems(value: unknown): InventoryItemView[] | null {
  if (!Array.isArray(value)) return null;
  const bySlot = new Map<string, InventoryItemView>();
  for (const raw of value.slice(0, CHEST_LIMITS.maxSlots)) {
    if (!isRecord(raw)) continue;
    const { slot, instanceId, itemId, qty } = raw;
    if (isSlot(slot) && isId(instanceId) && isId(itemId) && isCount(qty) && qty > 0) {
      bySlot.set(slot, { slot, instanceId, itemId, qty });
    }
  }
  return [...bySlot.values()];
}

function toSide(value: unknown): ChestSide | null {
  if (!isRecord(value)) return null;
  const { slots, revision, currency } = value;
  const items = toItems(value.items);
  if (!isCount(slots) || slots > CHEST_LIMITS.maxSlots) return null;
  if (!isCount(revision) || !isCount(currency) || !items) return null;
  return { slots, revision, currency, items };
}

export function toChestOpen(value: unknown): ChestOpenMessage | null {
  if (!isRecord(value)) return null;
  const { npcId, sharedPutLevel } = value;
  const [own, shared] = [toSide(value.own), toSide(value.shared)];
  if (!isId(npcId) || !own || !shared || !isCount(sharedPutLevel)) return null;
  return { npcId, own, shared, sharedPutLevel };
}

export function toChestDelta(value: unknown): ChestDeltaMessage | null {
  if (!isRecord(value)) return null;
  const { chest, revision, removed, currency, mine } = value;
  const upserted = toItems(value.upserted);
  if (!isOneOf<ChestKind>(CHEST_KINDS, chest) || !isCount(revision) || !upserted) return null;
  if (!Array.isArray(removed) || (currency !== undefined && !isCount(currency))) return null;
  return {
    chest,
    revision,
    upserted,
    removed: removed.slice(0, CHEST_LIMITS.maxSlots).filter(isSlot),
    ...(currency !== undefined && { currency }),
    mine: mine === true,
  };
}

export function toChestRejected(value: unknown): ChestRejectedMessage | null {
  if (!isRecord(value) || !isOneOf<ChestAction>(CHEST_ACTIONS, value.action)) return null;
  const reason: ChestRejectReason =
    typeof value.reason === 'string' && Object.hasOwn(CHEST_REJECT_REASONS, value.reason)
      ? (value.reason as ChestRejectReason)
      : 'failed';
  const params = isRecord(value.params) ? value.params : {};
  const level = isCount(params.level) && { level: params.level };
  const missing = isCount(params.missing) && { missing: params.missing };
  return {
    action: value.action,
    reason,
    i18nKey: CHEST_REJECT_REASONS[reason].i18nKey,
    ...((level || missing) && { params: { ...level, ...missing } }),
  };
}
