/**
 * M6 (ADR 0050, docs/milestones/M6.md §6.3): the two unit prices of a trade. They live here because
 * the item catalog of the client build (`itemCatalogOf`) bakes `sellPrice` in; everybody else uses
 * them through @ronnage/shared `shop.ts`. Pure, type-only imports (apps/client/vite.config.ts).
 */
import type { ItemType } from './schemas';

/** Keeps `100 * 1.15` from becoming 116 (or a floor from losing one) through binary fractions. */
const EPSILON = 1e-9;

/** What one piece costs in a shop: the base price times the shop's factor, rounded up, at least 1. */
export function buyUnitPrice(
  item: { readonly price: number },
  shop: { readonly price_factor: number },
): number {
  return Math.max(1, Math.ceil(item.price * shop.price_factor - EPSILON));
}

/** What any shop pays for one piece: rounded down, at least 1; 0 = nobody buys it (price 0). */
export function sellUnitPrice(
  item: { readonly type: ItemType; readonly price: number },
  rules: { readonly sell_factor: Readonly<Record<ItemType, number>> },
): number {
  if (item.price === 0) return 0;
  return Math.max(1, Math.floor(item.price * rules.sell_factor[item.type] + EPSILON));
}
