import { describe, expect, it } from 'vitest';
import { toChestDelta, toChestOpen, toChestRejected } from './chest-messages';

const item = { slot: 'chest:3', instanceId: 'a', itemId: 'item.pelt', qty: 4 };
const side = { slots: 48, revision: 2, currency: 0, items: [item] };
const open = { npcId: 'npc.a', own: side, shared: { ...side, currency: 9 }, sharedPutLevel: 5 };
const delta = { chest: 'own', revision: 3, upserted: [item], removed: ['chest:1'], mine: true };

describe('messages of the chests', () => {
  it('good ones pass as they are', () => {
    expect(toChestOpen(open)).toEqual(open);
    expect(toChestDelta(delta)).toEqual(delta);
    expect(toChestDelta({ ...delta, currency: 0 })?.currency).toBe(0);
  });

  it('things of a wrong shape are left out, the rest stays', () => {
    const items = [item, { ...item, slot: 'bag:1' }, { ...item, slot: 'chest:100' }, null, 7];
    const wrong = [
      { ...item, slot: 'chest:4', qty: 0 },
      { ...item, slot: 'chest:5', itemId: '' },
    ];
    expect(
      toChestOpen({ ...open, own: { ...side, items: [...items, ...wrong] } })?.own.items,
    ).toEqual([item]);
    expect(toChestDelta({ ...delta, removed: ['chest:1', 'bag:1', 3] })?.removed).toEqual([
      'chest:1',
    ]);
  });

  it('a message that makes no sense is dropped', () => {
    for (const bad of [null, [], 'x', {}, { ...open, own: null }, { ...open, sharedPutLevel: '5' }])
      expect(toChestOpen(bad)).toBeNull();
    expect(toChestOpen({ ...open, own: { ...side, slots: 101 } })).toBeNull();
    expect(toChestOpen({ ...open, own: { ...side, items: {} } })).toBeNull();
    for (const over of [{ chest: 'third' }, { revision: -1 }, { removed: 1 }, { currency: -1 }])
      expect(toChestDelta({ ...delta, ...over })).toBeNull();
    expect(toChestRejected({ action: 'steal', reason: 'busy' })).toBeNull();
  });

  it('texts of a refusal come from the table of the protocol, an unknown reason is a failure', () => {
    const said = {
      action: 'put',
      reason: 'chest_full',
      i18nKey: 'evil',
      params: { missing: 2, x: 1 },
    };
    expect(toChestRejected(said)).toEqual({
      action: 'put',
      reason: 'chest_full',
      i18nKey: 'error.chest.chest_full',
      params: { missing: 2 },
    });
    expect(toChestRejected({ action: 'open', reason: 'new', params: 'x' })).toEqual({
      action: 'open',
      reason: 'failed',
      i18nKey: 'error.chest.failed',
    });
  });
});
