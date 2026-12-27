/**
 * M6 (ADR 0050, docs/milestones/M6.md §9.2): types of the `shop` module. FINAL CONTRACT (designer,
 * step 0): commands, payloads, reasons and events are frozen; the bodies are W1's.
 */

/** Player intents (`actor` = the player's entity) = the protocol messages of the same name. */
export const SHOP_COMMANDS = {
  buy: 'shop.buy',
  sell: 'shop.sell',
  buyback: 'shop.buyback',
} as const;

export interface ShopBuyPayload {
  npcId: string;
  itemId: string;
  qty: number;
  total: number;
}
export interface ShopSellPayload {
  npcId: string;
  lines: Array<{ instanceId: string; qty: number }>;
  total: number;
}
export interface ShopBuybackPayload {
  npcId: string;
  entryId: string;
}

/**
 * Reasons of a refused or failed trade in check order (= protocol `SHOP_REJECT_REASONS`):
 * `CommandResult.reason` and `shop.rejected.reason`.
 */
export const SHOP_ERRORS = {
  invalid: 'invalid',
  dead: 'dead',
  no_session: 'no_session',
  out_of_range: 'out_of_range',
  /** A pending mutation of the player's own (a background one defers the command instead). */
  busy: 'busy',
  not_in_stock: 'not_in_stock',
  /** Sale: no such instance, or fewer pieces than asked. */
  not_found: 'not_found',
  equipped: 'equipped',
  not_sellable: 'not_sellable',
  buyback_gone: 'buyback_gone',
  price_changed: 'price_changed',
  not_enough_gold: 'not_enough_gold',
  bag_full: 'bag_full',
  /** The account has taken back too much in a row (the ledger budget of the server). */
  too_fast: 'too_fast',
  /** The DB refused or failed the transaction. */
  failed: 'failed',
} as const;
export type ShopError = (typeof SHOP_ERRORS)[keyof typeof SHOP_ERRORS];

export type ShopTradeKind = 'buy' | 'sell' | 'buyback';

/** One line that can be taken back; `price` = what the character got for the whole line. */
export interface SimBuybackEntry {
  /** `<mutation id of the sale>-<line>`. */
  entryId: string;
  itemId: string;
  qty: number;
  price: number;
}
