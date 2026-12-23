/**
 * `shop` (M6, ADR 0050, docs/milestones/M6.md §9.2, docs/modules/shop.md): buying, selling and
 * buy-back with the NPC a player trades with (`npc`). Every trade is one `inventory` mutation, so
 * the DB decides and the ledger records it; nothing changes before the commit.
 */
import { BalanceSchema, ItemSchema, ShopSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import './events';
import { buybackCommand, buyCommand, sellCommand } from './commands';
import { subscribeShop } from './subscriptions';
import { sweepSystem } from './systems';

export { buybackOf, shopOffersOf } from './api';
export {
  SHOP_COMMANDS,
  SHOP_ERRORS,
  type ShopBuybackPayload,
  type ShopBuyPayload,
  type ShopError,
  type ShopSellPayload,
  type ShopTradeKind,
  type SimBuybackEntry,
} from './types';

export const shopModule: GameModule = {
  id: 'shop',
  dependsOn: ['npc', 'inventory', 'vitals', 'presence'],
  contentSchemas: {
    items: z.record(z.string(), ItemSchema),
    shops: z.record(z.string(), ShopSchema),
    balance: z.looseObject({
      shop: BalanceSchema.shape.shop,
      npc: BalanceSchema.shape.npc,
      inventory: BalanceSchema.shape.inventory,
      currency: BalanceSchema.shape.currency,
    }),
  },
  commands: [buyCommand, sellCommand, buybackCommand],
  systems: [sweepSystem],
  subscribe: subscribeShop,
};
