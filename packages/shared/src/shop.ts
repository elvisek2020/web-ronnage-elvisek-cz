/**
 * M6 trading (ADR 0050, docs/milestones/M6.md §6.3): prices and totals. Server (sim module `shop`)
 * and client (trade window) call the same functions, so the `total` of a request is compared as an
 * integer, never as a float. Pure, no I/O.
 */
import {
  buyUnitPrice,
  sellUnitPrice,
  type Item,
  type Shop,
  type ShopRules,
} from '@ronnage/content-schema';

export { buyUnitPrice, sellUnitPrice };

/** One line of a sale: `unit` = `sellUnitPrice` of the item. */
export interface PricedLine {
  readonly unit: number;
  readonly qty: number;
}

/** Sum of `unit × qty`, null when a step leaves the safe integers (the trade is then `invalid`). */
export function sellTotal(lines: readonly PricedLine[]): number | null {
  let total = 0;
  for (const { unit, qty } of lines) {
    total += unit * qty;
    if (!Number.isSafeInteger(unit * qty) || !Number.isSafeInteger(total)) return null;
  }
  return total;
}

/** Price of `qty` pieces of a ware in `shop` (rounded per piece), null on overflow. */
export function buyTotal(
  item: Pick<Item, 'price'>,
  shop: Pick<Shop, 'price_factor'>,
  qty: number,
): number | null {
  return sellTotal([{ unit: buyUnitPrice(item, shop), qty }]);
}

/** Haraburdí: things that exist only to be sold (the sale list of the client ticks them). */
export function isJunk(item: Pick<Item, 'type'>): boolean {
  return item.type === 'material';
}

/** True when some shop buys the item. */
export function isSellable(
  item: Pick<Item, 'type' | 'price'>,
  rules: Pick<ShopRules, 'sell_factor'>,
): boolean {
  return sellUnitPrice(item, rules) > 0;
}
