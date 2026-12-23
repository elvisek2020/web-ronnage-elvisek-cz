import { NPC_LIMITS } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import {
  toNpcClosed,
  toNpcDialogue,
  toNpcRejected,
  toShopBuybackList,
  toShopOpen,
  toShopRejected,
} from './npc-messages';

const VESNA = 'npc.herbalist_vesna';
const DIALOGUE = {
  npcId: VESNA,
  node: 'first',
  textKey: 'npc_text.herbalist_vesna.first',
  options: [
    { id: 'shop', kind: 'shop', textKey: 'ui.npc.option.shop_potions' },
    { id: 'bye', kind: 'end', textKey: 'ui.npc.option.bye' },
  ],
};
const OPEN = {
  npcId: VESNA,
  shopId: 'shop.lipovec_potions',
  nameKey: 'shop.lipovec_potions.name',
  offers: [{ itemId: 'item.healing_draught', price: 40 }],
  buyback: [{ entryId: '5-1', itemId: 'item.wolf_pelt', qty: 3, price: 18 }],
};

describe('NPC and shop messages (M6)', () => {
  it('reads the recorded messages as they are', () => {
    expect(toNpcDialogue(DIALOGUE)).toEqual(DIALOGUE);
    expect(toShopOpen(OPEN)).toEqual(OPEN);
    expect(toShopBuybackList({ npcId: VESNA, entries: OPEN.buyback })).toEqual({
      npcId: VESNA,
      entries: OPEN.buyback,
    });
    expect(toNpcClosed({ npcId: VESNA, reason: 'left' })).toEqual({ npcId: VESNA, reason: 'left' });
  });

  it('drops a broken message and skips broken, repeated and surplus entries', () => {
    for (const parse of [toNpcDialogue, toNpcClosed, toNpcRejected, toShopOpen, toShopRejected]) {
      for (const bad of [null, 1, 'x', [], {}, { npcId: 5 }]) expect(parse(bad)).toBeNull();
    }
    expect(toNpcDialogue({ ...DIALOGUE, options: 'none' })).toBeNull();
    expect(
      toNpcDialogue({
        ...DIALOGUE,
        options: [null, { id: 'x', kind: 'fight', textKey: 'a' }, ...DIALOGUE.options],
      })?.options,
    ).toEqual(DIALOGUE.options);
    const many = Array.from({ length: 80 }, (_, i) => ({ itemId: `item.a${i}`, price: 1 }));
    expect(toShopOpen({ ...OPEN, offers: many })?.offers).toHaveLength(NPC_LIMITS.maxStock);
    expect(
      toShopOpen({
        ...OPEN,
        offers: [...OPEN.offers, ...OPEN.offers, { itemId: 'item.b', price: 0 }],
      })?.offers,
    ).toEqual(OPEN.offers);
    expect(
      toShopBuybackList({ npcId: VESNA, entries: [{ ...OPEN.buyback[0], entryId: 'x' }] })?.entries,
    ).toEqual([]);
  });

  it('takes texts of refusals from the protocol and knows a fallback for new reasons', () => {
    expect(toNpcRejected({ npcId: VESNA, reason: 'too_far', i18nKey: 'evil', seq: 7 })).toEqual({
      npcId: VESNA,
      reason: 'too_far',
      i18nKey: 'error.npc.too_far',
      seq: 7,
    });
    expect(toNpcRejected({ npcId: VESNA, reason: 'later' })?.reason).toBe('invalid');
    expect(toNpcClosed({ npcId: VESNA, reason: 'later' })?.reason).toBe('cancelled');
    expect(
      toShopRejected({ action: 'buy', reason: 'not_enough_gold', params: { missing: 40 } }),
    ).toEqual({
      action: 'buy',
      reason: 'not_enough_gold',
      i18nKey: 'error.shop.not_enough_gold',
      params: { missing: 40 },
    });
    expect(toShopRejected({ action: 'buy', reason: 'not_enough_gold' })?.i18nKey).toBe(
      'error.inventory.failed',
    );
    expect(toShopRejected({ action: 'sell', reason: 'later' })?.reason).toBe('failed');
    expect(toShopRejected({ action: 'steal', reason: 'busy' })).toBeNull();
  });
});
