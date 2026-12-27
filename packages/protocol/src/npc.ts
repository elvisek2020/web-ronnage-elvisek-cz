/**
 * M6 (protocol v11, ADR 0049, ADR 0050, docs/milestones/M6.md §8): NPC dialogue and shops. Own file
 * like travel.ts; client-messages.ts and server-messages.ts only take one spread each at the END of
 * their lists.
 *
 * FINAL CONTRACT (designer, M6 step 0). An NPC is static content addressed by its content id
 * (`npc.smith_radim`), never by a sim entity. The server owns the conversation (session, visible
 * options) and every trade; the client sends intents and shows answers. A successful trade is the
 * ordinary `inventory_delta` with the reason `shop_buy`, `shop_sell` or `shop_buyback`.
 */
import { z } from 'zod';
import { SIT_STAND_FIRST_I18N_KEY } from './rest';

/** Wire limits of the NPC and shop messages (content-build and the sim keep content below them). */
export const NPC_LIMITS = {
  /** Longest NPC, dialogue node, option, shop or item id. */
  maxIdLength: 64,
  /** Most options in one `npc_dialogue` (= `DialogueSchema` options per node). */
  maxOptions: 6,
  /** Most offers in one `shop_open` (= `ShopSchema.stock`). */
  maxStock: 60,
  /**
   * Most lines of one `shop_sell`. A full message is about 2.3 kB; the WebSocket transport closes a
   * connection above its default payload of 4 kB (test in npc.test.ts).
   */
  maxSellLines: 40,
  /** Most pieces of one `shop_buy` (= `balance.shop.max_buy_qty` at most; equipment is always 1). */
  maxBuyQty: 99,
  /** Most entries of the buy-back list (= `balance.shop.buyback_slots` at most). */
  maxBuyback: 20,
} as const;

const contentRef = (prefix: string) =>
  z
    .string()
    .max(NPC_LIMITS.maxIdLength)
    .regex(
      new RegExp(`^${prefix}\\.[a-z0-9]+(?:_[a-z0-9]+)*$`),
      `must be a content id like "${prefix}.some_name"`,
    );
const NpcRef = contentRef('npc');
const ItemRef = contentRef('item');
/** Dialogue node and option ids (snake_case). */
const DialogueRef = z
  .string()
  .min(1)
  .max(NPC_LIMITS.maxIdLength)
  .regex(/^[a-z0-9]+(?:_[a-z0-9]+)*$/);
const IntentSeq = z.number().int().nonnegative().max(0xffff_ffff);
/** Money as an integer (prices come from @ronnage/shared `shop.ts` on both sides). */
const Amount = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);

/** Id of a buy-back entry: `<inventory mutation id>-<line of the sale>`. */
export const BUYBACK_ENTRY_ID_PATTERN = /^[0-9]{1,16}-[0-9]{1,2}$/;

/**
 * C->S `npc_interact`: walk to the NPC when needed (a `path` echoing `seq`, like a loot approach)
 * and open its dialogue. Answered by `npc_dialogue` (at once or on arrival) or `npc_rejected`.
 * `seq` comes from the movement intent counter. `open: 'chest'` (M6.5) = a click on the chest beside a keeper: straight
 * to the chests, without the talk; a person without a chest ignores it.
 */
export const NpcInteractSchema = z.strictObject({
  npcId: NpcRef,
  seq: IntentSeq.optional(),
  open: z.literal('chest').optional(),
});
/**
 * C->S `npc_choose`: pick a visible option of the shown node. `goto` answers with the next
 * `npc_dialogue`, `shop` with `shop_open`, `end` with `npc_closed`; a stale node, an unknown or
 * hidden option is refused as `invalid`.
 */
export const NpcChooseSchema = z.strictObject({
  npcId: NpcRef,
  node: DialogueRef,
  option: DialogueRef,
});
/** C->S `npc_close`: end the own conversation (and trade). Never refused. */
export const NpcCloseSchema = z.strictObject({});
/** C->S `shop_buy`: `total` = the price the player saw (a difference = `price_changed`). */
export const ShopBuySchema = z.strictObject({
  npcId: NpcRef,
  itemId: ItemRef,
  qty: z.number().int().positive().max(NPC_LIMITS.maxBuyQty),
  total: Amount,
});
export const ShopSellLineSchema = z.strictObject({
  instanceId: z.uuid(),
  /** = `PROTOCOL_LIMITS.maxQty` (not imported: client-messages.ts imports this file). */
  qty: z.number().int().positive().max(9_999),
});
/** C->S `shop_sell`: all lines or nothing; every instance at most once. */
export const ShopSellSchema = z
  .strictObject({
    npcId: NpcRef,
    lines: z.array(ShopSellLineSchema).min(1).max(NPC_LIMITS.maxSellLines),
    total: Amount,
  })
  .refine(({ lines }) => new Set(lines.map((line) => line.instanceId)).size === lines.length, {
    error: 'instance ids must be unique',
    path: ['lines'],
  });
/** C->S `shop_buyback`: take one whole sold line back for exactly the paid price. */
export const ShopBuybackSchema = z.strictObject({
  npcId: NpcRef,
  entryId: z.string().regex(BUYBACK_ENTRY_ID_PATTERN),
});

export type NpcInteractMessage = z.output<typeof NpcInteractSchema>;
export type NpcChooseMessage = z.output<typeof NpcChooseSchema>;
export type NpcCloseMessage = z.output<typeof NpcCloseSchema>;
export type ShopBuyMessage = z.output<typeof ShopBuySchema>;
export type ShopSellLine = z.output<typeof ShopSellLineSchema>;
export type ShopSellMessage = z.output<typeof ShopSellSchema>;
export type ShopBuybackMessage = z.output<typeof ShopBuybackSchema>;

/** One-spread maps for client-messages.ts (keep at the END of both lists). */
export const NPC_CLIENT_MESSAGE_SCHEMAS = {
  npc_interact: NpcInteractSchema,
  npc_choose: NpcChooseSchema,
  npc_close: NpcCloseSchema,
  shop_buy: ShopBuySchema,
  shop_sell: ShopSellSchema,
  shop_buyback: ShopBuybackSchema,
} as const;
/** The three `shop_*` types also draw from `INVENTORY_MUTATION_RATE_LIMIT` (inventory.ts). */
export const NPC_CLIENT_MESSAGE_RATE_LIMITS = {
  npc_interact: 3,
  npc_choose: 4,
  npc_close: 2,
  shop_buy: 4,
  shop_sell: 3,
  shop_buyback: 3,
} as const satisfies Record<keyof typeof NPC_CLIENT_MESSAGE_SCHEMAS, number>;

/** What an option does (content `DialogueOption.kind`; the client picks icon and place by it). */
// M6.5: `chest` opens the chests of the character and of the account (chest.ts).
export const DIALOGUE_OPTION_KINDS = ['goto', 'shop', 'end', 'chest'] as const;
export type DialogueOptionKind = (typeof DIALOGUE_OPTION_KINDS)[number];

export interface DialogueOptionView {
  id: string;
  kind: DialogueOptionKind;
  textKey: string;
}

/**
 * S->C `npc_dialogue` (owner only): the current node with the options visible right now (server
 * evaluated). Replaces whatever node the client showed; also the first message of a conversation.
 */
export interface NpcDialogueMessage {
  npcId: string;
  node: string;
  textKey: string;
  options: DialogueOptionView[];
}

/**
 * Why a conversation ended (`npc_closed`; both windows close):
 * - `ended`: option `end` or `npc_close`;
 * - `left`: farther than `balance.npc.leave_range_m`;
 * - `attacked`: the character was hit (also a miss) or got a hostile effect;
 * - `action`: own auto-attack, own hostile skill or waystone travel;
 * - `died`: the character died;
 * - `cancelled`: the server ended it (takeover, reconnection, linger, maintenance);
 * - `walked_on`: M6.5, somebody on the road was held for too long and went on.
 */
export const NPC_CLOSE_REASONS = [
  'ended',
  'left',
  'attacked',
  'action',
  'died',
  'cancelled',
  'walked_on',
] as const;
export type NpcCloseReason = (typeof NPC_CLOSE_REASONS)[number];

/** S->C `npc_closed` (owner only). */
export interface NpcClosedMessage {
  npcId: string;
  reason: NpcCloseReason;
}

/** Why `npc_interact` / `npc_choose` was refused (check order: docs/milestones/M6.md §9.1). */
export const NPC_REJECT_REASONS = {
  invalid: { i18nKey: 'error.invalid_message' },
  /** No such NPC in the character's zone. */
  not_found: { i18nKey: 'error.invalid_message' },
  /** Farther than `balance.npc.approach_max_m`, or only a long way round. */
  too_far: { i18nKey: 'error.npc.too_far' },
  unreachable: { i18nKey: 'error.npc.unreachable' },
  /** Seated and out of `talk_range_m`: the character would have to walk. */
  sitting: { i18nKey: SIT_STAND_FIRST_I18N_KEY },
  /** Rooted. */
  immobile: { i18nKey: 'error.move_immobile' },
  in_combat: { i18nKey: 'error.npc.in_combat' },
  /** Channelling a waystone jump. */
  travelling: { i18nKey: 'error.npc.travelling' },
  dead: { i18nKey: 'error.you_are_dead' },
  /** M6.5: on the road and not to be stopped for a while (at a stop it can always be talked to). */
  walking_on: { i18nKey: 'error.npc.walking_on' },
} as const satisfies Record<string, { i18nKey: string }>;
export type NpcRejectReason = keyof typeof NPC_REJECT_REASONS;

/** S->C `npc_rejected` (owner only); `seq` of the refused or failed `npc_interact`. */
export interface NpcRejectedMessage {
  npcId: string;
  reason: NpcRejectReason;
  i18nKey: string;
  seq?: number;
}

/** One ware of an open shop; names, icons and stats come from the client's item catalog. */
export interface ShopOffer {
  itemId: string;
  /** Unit price (`buyUnitPrice` of @ronnage/shared). */
  price: number;
}

/** One sold line that can still be taken back. */
export interface BuybackEntry {
  entryId: string;
  itemId: string;
  qty: number;
  /** Price of the WHOLE entry (= what the character got for it). */
  price: number;
}

/**
 * S->C `shop_open` (owner only): answer to an option of kind `shop`; sent again after a
 * `price_changed` refusal. `offers` in content order (the client sorts), `buyback` newest first.
 */
export interface ShopOpenMessage {
  npcId: string;
  shopId: string;
  nameKey: string;
  offers: ShopOffer[];
  buyback: BuybackEntry[];
}

/** S->C `shop_buyback_list` (owner only): the whole list after each committed sale or buy-back. */
export interface ShopBuybackListMessage {
  npcId: string;
  entries: BuybackEntry[];
}

export type ShopAction = 'buy' | 'sell' | 'buyback';

/** Why a trade was refused or failed (nothing changed; check order: M6.md §9.2). */
export const SHOP_REJECT_REASONS = {
  invalid: { i18nKey: 'error.invalid_message' },
  dead: { i18nKey: 'error.you_are_dead' },
  /** No open shop with this NPC. */
  no_session: { i18nKey: 'error.shop.no_session' },
  out_of_range: { i18nKey: 'error.shop.no_session' },
  /** Another inventory change of the player is still being saved. */
  busy: { i18nKey: 'error.inventory.busy' },
  not_in_stock: { i18nKey: 'error.shop.not_in_stock' },
  /** `total` differs from the server's price; a fresh `shop_open` follows. */
  price_changed: { i18nKey: 'error.shop.price_changed' },
  /** `params.missing` = gold still needed. */
  not_enough_gold: { i18nKey: 'error.shop.not_enough_gold' },
  bag_full: { i18nKey: 'error.inventory.bag_full' },
  /** Sale: no such instance, or fewer pieces than asked. */
  not_found: { i18nKey: 'error.inventory.not_found' },
  equipped: { i18nKey: 'error.shop.equipped' },
  not_sellable: { i18nKey: 'error.shop.not_sellable' },
  buyback_gone: { i18nKey: 'error.shop.buyback_gone' },
  /** The account has taken back too much in a row (its budget of ledger rows). */
  too_fast: { i18nKey: 'error.shop.too_fast' },
  /** The database refused or failed. */
  failed: { i18nKey: 'error.inventory.failed' },
} as const satisfies Record<string, { i18nKey: string }>;
export type ShopRejectReason = keyof typeof SHOP_REJECT_REASONS;

/** S->C `shop_rejected` (owner only). `params.missing` with `not_enough_gold`. */
export interface ShopRejectedMessage {
  action: ShopAction;
  reason: ShopRejectReason;
  i18nKey: string;
  params?: { missing?: number };
}

/** S->C messages of this file; `ServerMessages` extends it at the END of server-messages.ts. */
export interface NpcServerMessages {
  npc_dialogue: NpcDialogueMessage;
  npc_closed: NpcClosedMessage;
  npc_rejected: NpcRejectedMessage;
  shop_open: ShopOpenMessage;
  shop_buyback_list: ShopBuybackListMessage;
  shop_rejected: ShopRejectedMessage;
}
