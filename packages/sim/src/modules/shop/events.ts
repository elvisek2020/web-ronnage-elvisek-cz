import type { EntityId } from '../../core';
import type { ShopError, ShopTradeKind } from './types';

declare module '../../core/events' {
  interface SimEvents {
    /**
     * M6: a trade was refused (command, also one deferred behind an automatic pickup) or its
     * transaction failed. The ONLY source of `shop_rejected`: exactly one per refused trade, so the
     * server ignores refusals of `shop.*` in the tick report and in `inventory.intent_rejected`.
     */
    'shop.rejected': {
      entity: EntityId;
      action: ShopTradeKind;
      npcId: string;
      reason: ShopError;
      /** `not_enough_gold`: gold still needed. */
      missing?: number;
    };
    /**
     * M6: the buy-back list of a character changed (committed sale or buy-back, `already_claimed`);
     * read it with `buybackOf`. `entity` null = the character is not in the zone.
     */
    'shop.buyback_changed': { characterId: string; entity: EntityId | null };
  }
}
