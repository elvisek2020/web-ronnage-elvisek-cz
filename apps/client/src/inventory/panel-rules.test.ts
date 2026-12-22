import { describe, expect, it } from 'vitest';
import { TEST_ITEM_CATALOG } from './item-catalog';
import { dropIntent } from './panel-rules';

const club = TEST_ITEM_CATALOG.items['item.test_club'];
const draught = TEST_ITEM_CATALOG.items['item.test_draught'];
const inBag = { slot: 'bag:2', instanceId: 'a', itemId: 'item.test_club', qty: 1 };
const equipped = { slot: 'equip:right_hand', instanceId: 'b', itemId: 'item.test_club', qty: 1 };

describe('dropIntent (M5 §10.2)', () => {
  it('moves inside the bag', () => {
    expect(dropIntent(inBag, 'bag:5', club)).toEqual({ kind: 'move', from: 'bag:2', to: 'bag:5' });
    expect(dropIntent(inBag, 'bag:2', club)).toBeNull();
  });

  it("equips only onto the item's own slot", () => {
    expect(dropIntent(inBag, 'equip:right_hand', club)).toEqual({ kind: 'equip', instanceId: 'a' });
    expect(dropIntent(inBag, 'equip:head', club)).toBeNull();
    const potion = { ...inBag, itemId: 'item.test_draught' };
    expect(dropIntent(potion, 'equip:right_hand', draught)).toBeNull();
    expect(dropIntent(inBag, 'equip:right_hand', undefined)).toBeNull();
  });

  it('unequips into a bag place, never onto another paper-doll slot', () => {
    expect(dropIntent(equipped, 'bag:0', club)).toEqual({
      kind: 'unequip',
      slot: 'right_hand',
      toSlot: 'bag:0',
    });
    expect(dropIntent(equipped, 'equip:left_hand', club)).toBeNull();
    expect(dropIntent(equipped, 'equip:right_hand', club)).toBeNull();
  });
});
