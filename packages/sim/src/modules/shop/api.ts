import type { ContentBundle } from '@ronnage/content-schema';
import { buyUnitPrice } from '@ronnage/shared';
import type { World } from '../../core';
import { shopStateOf } from './state';
import type { SimBuybackEntry } from './types';

/** Wares of a shop with their unit prices in content order (`shop_open.offers`). */
export function shopOffersOf(
  content: ContentBundle,
  shopId: string,
): Array<{ itemId: string; price: number }> {
  const shop = Object.hasOwn(content.shops, shopId) ? content.shops[shopId] : undefined;
  if (!shop) return [];
  return shop.stock.flatMap(({ item: itemId }) => {
    const item = Object.hasOwn(content.items, itemId) ? content.items[itemId] : undefined;
    return item ? [{ itemId, price: buyUnitPrice(item, shop) }] : [];
  });
}

/** What the character can take back, newest first (copies). */
export function buybackOf(world: World, characterId: string): SimBuybackEntry[] {
  return (shopStateOf(world).buyback.get(characterId)?.entries ?? []).map((entry) => ({
    ...entry,
  }));
}
