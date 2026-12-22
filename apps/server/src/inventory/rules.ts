import type { ContentBundle } from '@ronnage/content-schema';
import type { InventoryRules } from './types';

/** `InventoryRules` from the content bundle (both repositories, the room and the CLI). */
export function inventoryRulesOf(
  content: Pick<ContentBundle, 'items' | 'balance'>,
): InventoryRules {
  const { slots, max_stack: maxStack } = content.balance.inventory;
  return {
    bagSlots: slots,
    maxStackOf(itemId) {
      if (!Object.hasOwn(content.items, itemId)) return 1;
      return content.items[itemId]?.stackable ? maxStack : 1;
    },
  };
}
