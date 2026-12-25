/** Test fixture of the window of the chests (never imported by the client). */
import type { ChestOpenMessage, InventoryItemView } from '@ronnage/protocol';
import { uid } from '../shop/shop-fixture';

/** Things in their order (null = a free place); ids from `first` on. */
export const thingsIn = (
  first: number,
  things: readonly (readonly [string, number] | null)[],
): InventoryItemView[] =>
  things.flatMap((thing, index) =>
    thing
      ? [
          {
            slot: `chest:${index}`,
            instanceId: uid(first + index),
            itemId: `item.${thing[0]}`,
            qty: thing[1],
          },
        ]
      : [],
  );

/** Own things have the ids 100 …, shared ones 200 …. */
export const chestsOf = (
  own: Parameters<typeof thingsIn>[1],
  shared: Parameters<typeof thingsIn>[1] = [],
  over: { slots?: number; gold?: number; revision?: number } = {},
): ChestOpenMessage => {
  const { slots = 6, gold = 0, revision = 1 } = over;
  return {
    npcId: 'npc.keeper',
    own: { slots, revision, currency: 0, items: thingsIn(100, own) },
    shared: { slots, revision, currency: gold, items: thingsIn(200, shared) },
    sharedPutLevel: 5,
  };
};
