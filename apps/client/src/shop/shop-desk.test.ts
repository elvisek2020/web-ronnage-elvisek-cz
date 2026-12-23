import type { InventoryDeltaMessage } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import type { NeededItems } from '../npc/contracts';
import { SHOP_CATALOG, WARDEN, bagOf, offersOf, uid } from './shop-fixture';
import { ShopDesk, type Stamp } from './shop-desk';
import type { ShopRequest } from './shop-net';

const GOODS = ['vest', 'jerkin', 'guild_armor', 'robe', 'hood', 'draught'];
const PELTS = { entryId: '5-0', itemId: 'item.pelt', qty: 9, price: 54 };

interface Setup {
  goods?: string[];
  bag?: Parameters<typeof bagOf>[0];
  worn?: Parameters<typeof bagOf>[1];
  gold?: number;
  needed?: NeededItems;
}

function setup({
  goods = GOODS,
  bag = [
    ['draught', 6],
    ['pelt', 9],
    ['silk_gloves', 1],
    ['silk', 3],
    ['cap', 1],
  ],
  worn = { chest: 'vest', head: 'cap' },
  gold = 386,
  needed = { questFor: (id) => (id === 'item.silk' ? 'Hedvábné obvazy' : null) },
}: Setup = {}) {
  const model = bagOf(bag, worn, gold);
  const requests: ShopRequest[] = [];
  const stamps: Stamp[] = [];
  let pending: ShopRequest | null = null;
  const desk = new ShopDesk({
    catalog: SHOP_CATALOG,
    model,
    start: (request) => {
      requests.push(request);
      pending = request;
      return true;
    },
    busy: () => pending !== null,
    buyer: () => WARDEN,
    needed,
    className: (id) => id,
    maxBuyQty: 99,
    confirmPriceShare: 0.5,
    changed: () => undefined,
    committed: (stamp) => stamps.push(stamp),
  });
  model.subscribe(() => desk.refresh());
  desk.open(offersOf(...goods), [], true);
  const done = (delta: Partial<InventoryDeltaMessage>, added: string[] = []) => {
    const request = pending;
    if (!request) throw new Error('nothing pending');
    model.applyDelta({
      revision: (model.revision ?? 0) + 1,
      reason: 'shop_buy',
      upserted: [],
      removed: [],
      ...delta,
    });
    pending = null;
    desk.settled({ kind: 'done', request, added });
  };
  const refuse = (i18nKey: string) => {
    const request = pending;
    if (!request) throw new Error('nothing pending');
    pending = null;
    desk.settled({ kind: 'refused', request, i18nKey });
  };
  return { desk, model, requests, stamps, done, refuse };
}

const NEW = uid(500);
const bought = { slot: 'bag:9', instanceId: NEW, itemId: 'item.jerkin', qty: 1 };

describe('ShopDesk: goods', () => {
  it('opens on the best payable upgrade with exactly one selected row', () => {
    const { desk } = setup();
    expect(desk.rowPick).toBe('item.jerkin');
    expect(desk.bagPick).toBeNull();
    expect(desk.quip).toEqual({ key: 'ui.shop.quip.better' });
    expect(desk.rowIds.filter((id) => id === desk.rowPick)).toHaveLength(1);
  });

  it('changes nothing before the answer, then shows the purchase and offers to put it on', () => {
    const { desk, requests, stamps, done } = setup();
    desk.act();
    expect(requests).toEqual([
      { kind: 'buy', itemId: 'item.jerkin', qty: 1, total: 160, equip: false },
    ]);
    expect(desk.busy).toBe(true);
    expect(desk.purse).toBe(386);
    expect(stamps).toEqual([]);
    desk.act();
    desk.choose({ side: 'buy', id: 'item.vest' });
    expect(requests).toHaveLength(1);
    expect(desk.rowPick).toBe('item.jerkin');

    done({ upserted: [bought], currency: 226 }, [NEW]);
    expect(stamps).toEqual(['paid']);
    expect([desk.purse, desk.bought, desk.fresh]).toEqual([226, NEW, NEW]);
    desk.act();
    expect(requests[1]).toEqual({ kind: 'equip', instanceId: NEW });
    done({ reason: 'equip', upserted: [{ ...bought, slot: 'equip:chest' }], removed: ['bag:9'] });
    expect(desk.bought).toBeNull();
    expect(desk.quip).toEqual({ key: 'ui.shop.quip.bought' });
    // The finished page: what it cost and what it brought against the vest.
    expect(desk.paid).toBe(true);
    expect(desk.page).toMatchObject({ kind: 'deed', deal: { worn: true } });
    expect(desk.dressed).toMatchObject({ itemId: 'item.jerkin', sum: 160 });
    expect(desk.dressed?.deltas.map(({ stat, diff }) => [stat, diff])).toEqual([
      ['pdef', 3],
      ['max_hp', 10],
    ]);
    // One `Enter` too many goes on to the next upgrade and buys nothing.
    desk.act();
    expect([desk.rowPick, desk.ask, desk.dressed]).toEqual(['item.hood', null, null]);
    expect(requests).toHaveLength(2);
  });

  it('a worn piece: no gold button without another upgrade, one more only after a question', () => {
    const { desk, requests, done } = setup({ worn: { chest: 'jerkin', head: 'hood' } });
    desk.choose({ side: 'buy', id: 'item.jerkin' });
    expect([desk.nextUpgrade, desk.topUpgrade]).toEqual([null, null]);
    desk.act();
    expect([desk.rowPick, desk.ask]).toEqual(['item.jerkin', null]);
    desk.actSecond();
    expect([desk.ask, desk.paid]).toEqual(['worn', false]);
    desk.act();
    expect(requests).toMatchObject([{ kind: 'buy', itemId: 'item.jerkin', equip: false }]);
    // The second one stays in the bag: nothing asks to put on what is worn.
    done({ upserted: [bought], currency: 226 }, [NEW]);
    expect([desk.bought, desk.fresh, desk.dressed]).toEqual([null, NEW, null]);
    desk.act(true);
    expect(desk.ask).toBe('worn');
  });

  it('the way to the next upgrade leaves a filter that hides it', () => {
    const goods = ['swift_mace', 'jerkin', 'hood', 'draught', 'vest', 'cap', 'robe', 'guild_armor'];
    const { desk } = setup({
      goods: [...goods, 'strong_draught'],
      worn: { right_hand: 'swift_mace' },
    });
    desk.setFilter('weapon');
    desk.choose({ side: 'buy', id: 'item.swift_mace' });
    desk.act();
    expect([desk.filter, desk.rowPick]).toEqual([null, 'item.jerkin']);
  });

  it('„Koupit a nasadit“ asks for both, „Nechat v batohu“ ends the offer', () => {
    const { desk, requests, done } = setup();
    desk.actSecond();
    expect(requests).toMatchObject([{ kind: 'buy', equip: true }]);
    done({ upserted: [bought], currency: 226 }, [NEW]);
    desk.actSecond();
    expect(desk.bought).toBeNull();
    expect(requests).toHaveLength(1);
  });

  it('asks before something that cannot be used now; cancel keeps the page', () => {
    const { desk, requests } = setup();
    desk.choose({ side: 'buy', id: 'item.guild_armor' });
    desk.act();
    expect(desk.ask).toBe('unusable');
    expect(desk.layer).toBe('question');
    expect(requests).toEqual([]);
    desk.cancelAsk();
    expect([desk.layer, desk.rowPick]).toEqual(['window', 'item.guild_armor']);
    desk.act();
    desk.act();
    expect(requests).toHaveLength(1);
  });

  it('asks about a big expense only after a double click', () => {
    const { desk, requests } = setup({ gold: 200 });
    desk.act(true);
    expect(desk.ask).toBe('expensive');
    desk.cancelAsk();
    desk.act();
    expect(requests).toHaveLength(1);
  });

  it('never trades from an „off“ button', () => {
    const { desk, requests } = setup({ gold: 10 });
    desk.choose({ side: 'buy', id: 'item.jerkin' });
    desk.act();
    desk.act(true);
    desk.actSecond();
    expect(requests).toEqual([]);
    expect(desk.quip).toEqual({ key: 'ui.shop.quip.poor' });
  });

  it('keeps the page and the count after supplies, clamped to the purse', () => {
    const { desk, done } = setup();
    desk.choose({ side: 'buy', id: 'item.draught' });
    desk.setQty(99);
    expect(desk.qty).toBe(9);
    desk.setQty(6);
    desk.act();
    const stack = { slot: 'bag:0', instanceId: uid(1), itemId: 'item.draught', qty: 12 };
    done({ upserted: [stack], currency: 146 });
    expect([desk.rowPick, desk.qty, desk.bought]).toEqual(['item.draught', 3, null]);
    expect(desk.fresh).toBe(uid(1));
  });

  it('a refusal keeps the page and says why; the next pick clears it', () => {
    const { desk, refuse, stamps } = setup();
    desk.act();
    refuse('error.shop.price_changed');
    expect(desk.note).toEqual({ key: 'error.shop.price_changed' });
    expect(desk.quip).toBe(desk.note);
    desk.open([{ itemId: 'item.jerkin', price: 170 }], [], false);
    expect(desk.page).toMatchObject({ kind: 'deed', deal: { sum: 170 } });
    expect(desk.note).not.toBeNull();
    desk.choose({ side: 'buy', id: 'item.jerkin' });
    expect(desk.note).toBeNull();
    expect(stamps).toEqual([]);
  });

  it('the question about a second piece counts from the purse of now', () => {
    const { desk, done } = setup();
    desk.actSecond();
    done({ upserted: [bought], currency: 226 }, [NEW]);
    desk.act();
    done({ reason: 'equip', upserted: [{ ...bought, slot: 'equip:chest' }], removed: ['bag:9'] });
    expect([desk.paid, desk.purse]).toEqual([true, 226]);
    desk.actSecond();
    expect([desk.ask, desk.paid]).toEqual(['worn', false]);
    expect(desk.page).toMatchObject({ deal: { sum: 160, rest: 66 } });
    desk.cancelAsk();
    expect(desk.paid).toBe(true);
  });

  it('a refusal that no longer holds is not left in the mouth of the merchant', () => {
    const { desk, refuse } = setup();
    desk.choose({ side: 'buy', id: 'item.draught' });
    const said = desk.quip;
    desk.act();
    refuse('error.shop.price_changed');
    expect(desk.quip).toBe(desk.note);
    desk.setQty(2);
    expect([desk.note, desk.quip]).toEqual([null, said]);
    desk.act();
    refuse('error.shop.price_changed');
    desk.act();
    expect([desk.busy, desk.note, desk.quip]).toEqual([true, null, said]);
  });

  it('moves the selection inside its ends', () => {
    const { desk } = setup();
    expect(desk.rowIds).toEqual([
      'item.jerkin',
      'item.hood',
      'item.draught',
      'item.vest',
      'item.guild_armor',
    ]);
    expect(desk.rowAt(-1)).toBe('item.jerkin');
    expect(desk.rowAt(1)).toBe('item.hood');
    expect(desk.rowAt('last')).toBe('item.guild_armor');
    desk.toggleOther();
    expect(desk.rowIds.at(-1)).toBe('item.robe');
  });
});

describe('ShopDesk: bag', () => {
  it('offers a stack whole, sells it and offers the way back', () => {
    const { desk, requests, done } = setup();
    desk.choose({ side: 'sell', id: uid(2) });
    expect(desk.qty).toBe(9);
    desk.act();
    expect(requests).toEqual([
      { kind: 'sell', lines: [{ instanceId: uid(2), qty: 9 }], total: 54 },
    ]);
    done({ reason: 'shop_sell', removed: ['bag:1'], currency: 440 });
    expect(desk.page).toMatchObject({ kind: 'empty', sold: { sum: 54 }, undo: null });
    desk.setBuyback([PELTS]);
    expect(desk.page).toMatchObject({ kind: 'empty', undo: { entryId: '5-0' } });
    desk.undo();
    expect(requests[1]).toEqual({ kind: 'buyback', entryId: '5-0' });
  });

  it('keeps a part of a stack on the leaf', () => {
    const { desk, done } = setup();
    desk.choose({ side: 'sell', id: uid(2) });
    desk.setQty(4);
    desk.act();
    const rest = { slot: 'bag:1', instanceId: uid(2), itemId: 'item.pelt', qty: 5 };
    done({ reason: 'shop_sell', upserted: [rest], currency: 410 });
    expect([desk.bagPick, desk.qty]).toEqual([uid(2), 4]);
  });

  it('asks before a rare thing and before quest material', () => {
    const { desk, requests } = setup();
    desk.choose({ side: 'sell', id: uid(3) });
    desk.act();
    expect(desk.ask).toBe('rare');
    desk.choose({ side: 'sell', id: uid(4) });
    expect([desk.ask, desk.quip?.key]).toEqual([null, 'ui.shop.quip.quest']);
    desk.act();
    expect(desk.ask).toBe('quest');
    expect(requests).toEqual([]);
  });

  it('drops the pick when the thing is gone', () => {
    const { desk, model } = setup();
    desk.choose({ side: 'sell', id: uid(2) });
    model.applyDelta({ revision: 2, reason: 'destroy', upserted: [], removed: ['bag:1'] });
    expect([desk.pick, desk.page.kind]).toEqual([null, 'empty']);
  });
});

describe('ShopDesk: sale list and buy-back', () => {
  it('ticks free materials only and sells what is ticked', () => {
    const { desk, requests, stamps, done } = setup();
    expect(desk.junkOffer).toEqual({ sum: 54, count: 3 });
    desk.openSale();
    expect(desk.layer).toBe('sale_list');
    const { page } = desk;
    if (page.kind !== 'sale') throw new Error('no sale list');
    expect(page.lines.map((line) => [line.item.id, desk.isTicked(line)])).toEqual([
      ['item.pelt', true],
      ['item.silk', false],
      ['item.cap', false],
    ]);
    desk.tick(uid(5), true);
    desk.act();
    expect(requests).toEqual([
      {
        kind: 'sell',
        lines: [
          { instanceId: uid(2), qty: 9 },
          { instanceId: uid(5), qty: 1 },
        ],
        total: 56,
      },
    ]);
    done({ reason: 'shop_sell', removed: ['bag:1', 'bag:4'], currency: 442 });
    expect(stamps).toEqual(['got']);
    const pelts = { itemId: 'item.pelt', qty: 9 };
    expect(desk.page).toMatchObject({
      kind: 'empty',
      sold: { lines: [pelts, { itemId: 'item.cap', qty: 1 }], sum: 56 },
      undo: null,
    });
  });

  it('one line sold through the list can be taken back right there', () => {
    const { desk, done } = setup();
    desk.openSale();
    desk.act();
    done({ reason: 'shop_sell', removed: ['bag:1'], currency: 440 });
    desk.setBuyback([PELTS]);
    expect(desk.page).toMatchObject({ kind: 'empty', sold: { sum: 54 }, undo: PELTS });
  });

  it('gear alone is counted, not valued: nothing would be sold without a tick', () => {
    expect(
      setup({
        bag: [
          ['cap', 1],
          ['vest', 1],
        ],
      }).desk.junkOffer,
    ).toEqual({ sum: 0, count: 2 });
    expect(setup({ bag: [['draught', 2]] }).desk.junkOffer).toBeNull();
  });

  it('sells more than 40 lines in batches and stamps once', () => {
    const bag = Array.from({ length: 95 }, () => ['pelt', 1] as const);
    const { desk, requests, stamps, done } = setup({ bag });
    desk.openSale();
    desk.act();
    const range = (from: number, to: number) =>
      Array.from({ length: to - from }, (_, index) => `bag:${from + index}`);
    done({ reason: 'shop_sell', removed: range(0, 40) });
    done({ reason: 'shop_sell', removed: range(40, 80) });
    expect(stamps).toEqual([]);
    done({ reason: 'shop_sell', removed: range(80, 95) });
    expect(requests.map((request) => (request.kind === 'sell' ? request.lines.length : 0))).toEqual(
      [40, 40, 15],
    );
    expect(stamps).toEqual(['got']);
    expect(desk.page).toMatchObject({ kind: 'empty', sold: { sum: 570 } });
  });

  it('closing the list returns to the thing before it', () => {
    const { desk } = setup();
    desk.openSale();
    desk.closeSale();
    expect([desk.layer, desk.rowPick]).toEqual(['window', 'item.jerkin']);
  });

  it('a tab never leaves the deed of another one behind', () => {
    const { desk, requests } = setup();
    desk.setTab('back');
    expect(desk.page).toMatchObject({ kind: 'empty', sold: null });
    desk.setTab('wares');
    desk.setBuyback([PELTS]);
    desk.setTab('back');
    expect(desk.page).toMatchObject({ kind: 'deed', subject: { side: 'back' } });
    desk.act();
    expect(requests).toEqual([{ kind: 'buyback', entryId: '5-0' }]);
    desk.setTab('bag');
    expect(desk.tab).toBe('back');
  });

  it('shows the bag as a tab in the narrow room', () => {
    const { desk } = setup();
    desk.setTab('bag');
    expect([desk.bagPick, desk.rowPick]).toEqual([uid(1), null]);
    desk.setTab('wares');
    expect(desk.rowPick).toBe('item.jerkin');
  });
});
