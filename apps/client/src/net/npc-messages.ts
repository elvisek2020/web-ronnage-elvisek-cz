/**
 * M6 (docs/milestones/M6.md §8.2): shape checks of the dialogue and shop owner messages. Like
 * `inventory-messages.ts`: a malformed message never crashes the client, lists are capped by
 * `NPC_LIMITS`, the texts of refusals always come from the protocol tables, an unknown reason falls
 * back to a known one (`cancelled`, `invalid`, `failed`).
 */
import {
  BUYBACK_ENTRY_ID_PATTERN,
  DIALOGUE_OPTION_KINDS,
  NPC_CLOSE_REASONS,
  NPC_LIMITS,
  NPC_REJECT_REASONS,
  SHOP_REJECT_REASONS,
  type BuybackEntry,
  type DialogueOptionKind,
  type DialogueOptionView,
  type NpcCloseReason,
  type NpcClosedMessage,
  type NpcDialogueMessage,
  type NpcRejectReason,
  type NpcRejectedMessage,
  type ShopAction,
  type ShopBuybackListMessage,
  type ShopOffer,
  type ShopOpenMessage,
  type ShopRejectReason,
  type ShopRejectedMessage,
} from '@ronnage/protocol';

/** Longest i18n key read from the wire. */
const MAX_KEY_LENGTH = 160;
const SHOP_ACTIONS: readonly ShopAction[] = ['buy', 'sell', 'buyback'];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= NPC_LIMITS.maxIdLength;
const isKey = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_KEY_LENGTH;
const isAmount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 1;

/** Valid entries of a list, at most `max`, each id once (the first one wins); null = no list. */
function listOf<T>(
  value: unknown,
  max: number,
  parse: (raw: unknown) => T | null,
  idOf: (entry: T) => string,
): T[] | null {
  if (!Array.isArray(value)) return null;
  const entries = new Map<string, T>();
  for (const raw of value.slice(0, max)) {
    const entry = parse(raw);
    if (entry !== null && !entries.has(idOf(entry))) entries.set(idOf(entry), entry);
  }
  return [...entries.values()];
}

function toOption(raw: unknown): DialogueOptionView | null {
  if (!isRecord(raw)) return null;
  const { id, kind, textKey } = raw;
  if (!isId(id) || !isKey(textKey)) return null;
  if (!(DIALOGUE_OPTION_KINDS as readonly unknown[]).includes(kind)) return null;
  return { id, kind: kind as DialogueOptionKind, textKey };
}

export function toNpcDialogue(value: unknown): NpcDialogueMessage | null {
  if (!isRecord(value)) return null;
  const { npcId, node, textKey } = value;
  if (!isId(npcId) || !isId(node) || !isKey(textKey)) return null;
  const options = listOf(value.options, NPC_LIMITS.maxOptions, toOption, (option) => option.id);
  return options && { npcId, node, textKey, options };
}

export function toNpcClosed(value: unknown): NpcClosedMessage | null {
  if (!isRecord(value) || !isId(value.npcId)) return null;
  const known = (NPC_CLOSE_REASONS as readonly unknown[]).includes(value.reason);
  return { npcId: value.npcId, reason: known ? (value.reason as NpcCloseReason) : 'cancelled' };
}

export function toNpcRejected(value: unknown): NpcRejectedMessage | null {
  if (!isRecord(value) || !isId(value.npcId)) return null;
  const { npcId, reason, seq } = value;
  const known: NpcRejectReason =
    typeof reason === 'string' && Object.hasOwn(NPC_REJECT_REASONS, reason)
      ? (reason as NpcRejectReason)
      : 'invalid';
  return {
    npcId,
    reason: known,
    i18nKey: NPC_REJECT_REASONS[known].i18nKey,
    ...(Number.isSafeInteger(seq) ? { seq: seq as number } : {}),
  };
}

function toOffer(raw: unknown): ShopOffer | null {
  if (!isRecord(raw) || !isId(raw.itemId) || !isAmount(raw.price)) return null;
  return { itemId: raw.itemId, price: raw.price };
}

function toBuybackEntry(raw: unknown): BuybackEntry | null {
  if (!isRecord(raw)) return null;
  const { entryId, itemId, qty, price } = raw;
  if (typeof entryId !== 'string' || !BUYBACK_ENTRY_ID_PATTERN.test(entryId)) return null;
  if (!isId(itemId) || !isAmount(qty) || !isAmount(price)) return null;
  return { entryId, itemId, qty, price };
}

const toBuyback = (value: unknown): BuybackEntry[] | null =>
  listOf(value, NPC_LIMITS.maxBuyback, toBuybackEntry, (entry) => entry.entryId);

export function toShopOpen(value: unknown): ShopOpenMessage | null {
  if (!isRecord(value)) return null;
  const { npcId, shopId, nameKey } = value;
  if (!isId(npcId) || !isId(shopId) || !isKey(nameKey)) return null;
  const offers = listOf(value.offers, NPC_LIMITS.maxStock, toOffer, (offer) => offer.itemId);
  const buyback = toBuyback(value.buyback);
  return offers && buyback && { npcId, shopId, nameKey, offers, buyback };
}

export function toShopBuybackList(value: unknown): ShopBuybackListMessage | null {
  if (!isRecord(value) || !isId(value.npcId)) return null;
  const entries = toBuyback(value.entries);
  return entries && { npcId: value.npcId, entries };
}

export function toShopRejected(value: unknown): ShopRejectedMessage | null {
  if (!isRecord(value)) return null;
  const { action, reason, params } = value;
  if (!(SHOP_ACTIONS as readonly unknown[]).includes(action)) return null;
  const known: ShopRejectReason =
    typeof reason === 'string' && Object.hasOwn(SHOP_REJECT_REASONS, reason)
      ? (reason as ShopRejectReason)
      : 'failed';
  const missing = isRecord(params) && isAmount(params.missing) ? params.missing : null;
  // The text of `not_enough_gold` needs the number; without it the plain refusal is said.
  const reasonKey = known === 'not_enough_gold' && missing === null ? 'failed' : known;
  return {
    action: action as ShopAction,
    reason: known,
    i18nKey: SHOP_REJECT_REASONS[reasonKey].i18nKey,
    ...(missing === null ? {} : { params: { missing } }),
  };
}
