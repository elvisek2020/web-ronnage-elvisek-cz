import { NPC_LIMITS } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { NO_NEEDED_ITEMS } from '../npc/contracts';
import { MAGE, SHOP_CATALOG, WARDEN, bagOf, itemOf, offersOf, uid } from './shop-fixture';
import {
  askText,
  bagRoomFor,
  bestPick,
  compareWithWorn,
  dealOf,
  filtersOf,
  groupsOf,
  isExpensive,
  isOfKind,
  maxQtyOf,
  quipOf,
  rowStretch,
  lineOf,
  saleRequest,
  saleThings,
  type SaleKind,
  saleValue,
  waresOf,
  wornFor,
  type DealContext,
  type Subject,
} from './shop-model';

const STOCK = waresOf(
  offersOf('vest', 'jerkin', 'guild_armor', 'robe', 'cap', 'hood', 'draught'),
  SHOP_CATALOG,
);
const wornVest = bagOf([], { chest: 'vest', head: 'cap' });
const goods = (model = wornVest, buyer = WARDEN) => ({
  buyer,
  worn: (item: Parameters<typeof wornFor>[0]) => wornFor(item, model, SHOP_CATALOG),
});

describe('comparison with the worn piece', () => {
  it('„Lepší“ needs a better score and no loss', () => {
    const jerkin = compareWithWorn(itemOf('jerkin'), itemOf('vest'), WARDEN);
    expect(jerkin.verdict).toBe('better');
    expect(jerkin.strongest).toMatchObject({ stat: 'pdef', diff: 3 });
    expect(jerkin.deltas.map(({ stat }) => stat)).toEqual(['pdef', 'max_hp']);
    expect(compareWithWorn(itemOf('vest'), itemOf('jerkin'), WARDEN).verdict).toBe('worse');
    expect(compareWithWorn(itemOf('vest'), itemOf('vest'), WARDEN).verdict).toBe('worn');
    expect(compareWithWorn(itemOf('vest'), null, WARDEN).verdict).toBe('better');
  });

  it('leaves a gain with a loss to the numbers', () => {
    const club = compareWithWorn(itemOf('club'), itemOf('swift_mace'), WARDEN);
    expect(club.verdict).toBe('mixed');
    expect(club.strongest).toMatchObject({ stat: 'patk', diff: 2 });
  });

  it('counts the main stat of the class for weapons, not the other attack', () => {
    const rod = { ...itemOf('club'), id: 'item.rod', stats: { matk: 5 } };
    expect(compareWithWorn(rod, null, MAGE).verdict).toBe('better');
    expect(compareWithWorn(rod, null, WARDEN).verdict).toBe('mixed');
  });

  it('says „stejně dobré“ for equal numbers', () => {
    const twin = { ...itemOf('vest'), id: 'item.twin' };
    expect(compareWithWorn(twin, itemOf('vest'), WARDEN)).toMatchObject({
      verdict: 'same',
      strongest: null,
    });
  });
});

describe('goods', () => {
  it('groups by use: now (better first), later levels, other classes only when asked', () => {
    const list = groupsOf(STOCK, goods(), null, false);
    expect(
      list.groups.map(({ title, wares }) => [title.key, wares.map(({ item }) => item.id)]),
    ).toEqual([
      ['ui.shop.group_now', ['item.jerkin', 'item.hood', 'item.draught', 'item.vest', 'item.cap']],
      ['ui.shop.group_level', ['item.guild_armor']],
    ]);
    expect(list.groups[1]?.title.params).toEqual({ level: 6 });
    expect(list.otherCount).toBe(1);
    const all = groupsOf(STOCK, goods(), null, true);
    expect(all.groups.at(-1)).toMatchObject({ title: { key: 'ui.shop.group_other' } });
    expect(groupsOf(STOCK, goods(), 'consumable', false).groups).toHaveLength(1);
  });

  it('knows a shop of supplies and one with nothing for the class', () => {
    const potions = waresOf(offersOf('draught', 'strong_draught'), SHOP_CATALOG);
    expect(groupsOf(potions, goods(), null, false).groups.map(({ title }) => title.key)).toEqual([
      'ui.shop.group_supplies',
      'ui.shop.group_level',
    ]);
    const robes = waresOf(offersOf('robe'), SHOP_CATALOG);
    expect(groupsOf(robes, goods(), null, false)).toMatchObject({
      groups: [],
      nothingForMe: true,
      otherCount: 1,
    });
  });

  it('offers filters only in a big mixed shop', () => {
    expect(filtersOf(STOCK)).toEqual([]);
    expect(filtersOf([...STOCK, ...STOCK])).toEqual(['armor', 'consumable']);
    const armour = STOCK.filter(({ item }) => item.type === 'armor');
    expect(filtersOf([...armour, ...armour])).toEqual([]);
  });

  it('opens on the dearest upgrade the purse can pay, never on something worse', () => {
    expect(bestPick(STOCK, goods(), 386)).toBe('item.jerkin');
    expect(bestPick(STOCK, goods(), 130)).toBe('item.hood');
    expect(bestPick(STOCK, goods(), 5)).toBe('item.jerkin');
    const dressed = goods(bagOf([], { chest: 'jerkin', head: 'hood' }));
    expect(bestPick(STOCK, dressed, 999)).toBe('item.guild_armor');
    const best = goods(bagOf([], { chest: 'guild_armor', head: 'hood' }));
    expect(bestPick(STOCK, best, 999)).toBeNull();
    const potions = waresOf(offersOf('strong_draught', 'draught'), SHOP_CATALOG);
    expect(bestPick(potions, goods(), 0)).toBe('item.draught');
  });

  it('skips an offer this build does not know', () => {
    expect(waresOf([{ itemId: 'item.later', price: 5 }], SHOP_CATALOG)).toEqual([]);
  });
});

describe('the deed', () => {
  const buy = (name: string): Subject => ({
    side: 'buy',
    item: itemOf(name),
    unit: itemOf(name).price,
  });
  const sell = (name: string, qty = 1): Subject => ({
    side: 'sell',
    item: itemOf(name),
    unit: itemOf(name).sellPrice,
    entry: { slot: 'bag:0', instanceId: uid(1), itemId: `item.${name}`, qty },
  });
  const context = (over: Partial<DealContext> = {}): DealContext => ({
    buyer: WARDEN,
    purse: 386,
    qty: 1,
    room: 40,
    isWorn: false,
    quest: null,
    junkValue: 0,
    className: (id) => id,
    ...over,
  });

  it('payable gear: buy, or buy and equip', () => {
    expect(dealOf(buy('jerkin'), context())).toEqual({
      sum: 160,
      rest: 226,
      blocked: null,
      verb: { key: 'ui.shop.buy' },
      canEquipNow: true,
      worn: false,
      reason: null,
      ask: null,
    });
    expect(dealOf(buy('jerkin'), context({ isWorn: true }))).toMatchObject({
      canEquipNow: false,
      ask: 'worn',
    });
    expect(dealOf(buy('draught'), context({ qty: 5 }))).toMatchObject({
      sum: 200,
      verb: { key: 'ui.shop.buy_n', params: { qty: 5 } },
      canEquipNow: false,
    });
  });

  it('too poor: off with the reason, and what the junk would bring', () => {
    const poor = dealOf(buy('jerkin'), context({ purse: 74, junkValue: 108 }));
    expect(poor).toMatchObject({
      rest: -86,
      blocked: { key: 'ui.shop.no_gold' },
      canEquipNow: false,
      reason: { bad: true, text: { key: 'ui.shop.junk_value', params: { amount: 108 } } },
    });
    expect(dealOf(buy('jerkin'), context({ purse: 74 })).reason?.text.key).toBe(
      'ui.shop.hunt_hint',
    );
  });

  it('later level and other class: buying is allowed after a question', () => {
    expect(dealOf(buy('guild_armor'), context())).toMatchObject({
      blocked: null,
      ask: 'unusable',
      canEquipNow: false,
      reason: { text: { key: 'ui.shop.why_level', params: { level: 6, have: 5 } } },
    });
    expect(dealOf(buy('robe'), context())).toMatchObject({
      ask: 'unusable',
      reason: { text: { key: 'ui.shop.why_class', params: { class: 'class.rune_mage' } } },
    });
  });

  it('full bag: off with the reason, a stack with room still takes more', () => {
    expect(dealOf(buy('jerkin'), context({ room: 0 })).blocked).toEqual({
      key: 'ui.shop.bag_full',
    });
    const full = bagOf([['draught', 990]], {}, 1000, 1);
    expect(bagRoomFor(itemOf('draught'), full.entries(), 1)).toBe(9);
    expect(bagRoomFor(itemOf('jerkin'), full.entries(), 1)).toBe(0);
    expect(bagRoomFor(itemOf('jerkin'), full.entries(), 3)).toBe(2);
  });

  it('sale: whole stack, questions for rare things and quest materials, nothing without a price', () => {
    expect(dealOf(sell('pelt', 9), context({ qty: 9 }))).toMatchObject({
      sum: 54,
      rest: 440,
      verb: { key: 'ui.shop.sell_n', params: { qty: 9 } },
      ask: null,
    });
    expect(dealOf(sell('silk_gloves'), context()).ask).toBe('rare');
    expect(dealOf(sell('silk'), context({ quest: 'Hedvábí' }))).toMatchObject({
      ask: 'quest',
      reason: { icon: 'quest', text: { params: { quest: 'Hedvábí' } } },
    });
    expect(dealOf(sell('token'), context()).blocked).toEqual({ key: 'ui.shop.unsellable' });
  });

  it('buy-back: the price of the whole entry', () => {
    const entry = { entryId: '5-0', itemId: 'item.pelt', qty: 3, price: 18 };
    const back: Subject = { side: 'back', item: itemOf('pelt'), entry };
    expect(dealOf(back, context())).toMatchObject({
      sum: 18,
      rest: 368,
      verb: { key: 'ui.shop.take_back' },
      ask: null,
    });
    expect(maxQtyOf(back, 386, 40)).toBe(3);
  });

  it('limits the count by purse, room and the server rule, never below one', () => {
    expect(maxQtyOf(buy('draught'), 386, 999)).toBe(9);
    expect(maxQtyOf(buy('draught'), 99_999, 999)).toBe(NPC_LIMITS.maxBuyQty);
    expect(maxQtyOf(buy('draught'), 99_999, 7)).toBe(7);
    expect(maxQtyOf(buy('draught'), 3, 999)).toBe(1);
    expect(maxQtyOf(buy('jerkin'), 99_999, 40)).toBe(1);
    expect(maxQtyOf(sell('pelt', 9), 0, 0)).toBe(9);
  });

  it('a double click asks before half of the purse goes', () => {
    expect(isExpensive({ sum: 200, rest: 186 }, 386, 0.5)).toBe(true);
    expect(isExpensive({ sum: 160, rest: 226 }, 386, 0.5)).toBe(false);
    expect(isExpensive({ sum: 500, rest: -114 }, 386, 0.5)).toBe(false);
    expect(askText('expensive', { sum: 200, rest: 186 }, '')).toEqual({
      key: 'ui.shop.confirm_expensive',
      params: { amount: 200, rest: 186 },
    });
    expect(askText('rare', { sum: 1, rest: 1 }, 'vzácná').params).toEqual({ rarity: 'vzácná' });
  });

  it('gives the merchant a line for every situation', () => {
    const line = (subject: Subject, over: Partial<DealContext> = {}) =>
      quipOf(
        subject,
        context(over),
        subject.item.slot === null ? null : compareWithWorn(subject.item, itemOf('vest'), WARDEN),
      );
    expect(line(buy('jerkin'))).toBe('better');
    expect(line(buy('vest'))).toBe('same');
    expect(line(buy('jerkin'), { purse: 1 })).toBe('poor');
    expect(line(buy('guild_armor'))).toBe('level');
    expect(line(buy('robe'))).toBe('class');
    expect(line(buy('draught'))).toBe('supply');
    expect(line(sell('pelt'))).toBe('sell');
    expect(line(sell('silk'), { quest: 'x' })).toBe('quest');
  });
});

describe('sale list (M4.18)', () => {
  const needed = {
    questFor: (id: string) => (id === 'item.silk' ? 'Hedvábné obvazy' : null),
    pieces: () => 4,
    asked: (id: string) => id === 'item.silk',
  };
  const model = bagOf(
    [
      ['cap', 1],
      ['draught', 6],
      ['pelt', 9],
      ['jerkin', 1],
      ['silk_gloves', 1],
      ['silk', 3],
      ['token', 2],
      ['silk', 5],
      ['robe', 1],
      ['club', 1],
    ],
    { chest: 'vest', head: 'hood' },
  );
  const context = { ...goods(model), catalog: SHOP_CATALOG, needed };
  const things = saleThings(model.entries(), context);
  const most = (list: typeof things) => list.map(({ item, max }) => [item.id, max]);

  it('is everything of the bag somebody buys, without what a running quest still needs', () => {
    expect(most(things)).toEqual([
      ['item.cap', 1],
      ['item.draught', 6],
      ['item.pelt', 9],
      ['item.jerkin', 1],
      ['item.silk_gloves', 1],
      // Four are wanted: the whole first stack and one piece of the second one stay.
      ['item.silk', 0],
      ['item.silk', 4],
      ['item.robe', 1],
      ['item.club', 1],
    ]);
    // Nobody says how many: the whole of it stays.
    const all = saleThings(model.entries(), {
      catalog: SHOP_CATALOG,
      needed: { questFor: needed.questFor },
    });
    expect(all.filter(({ item }) => item.id === 'item.silk').map(({ max }) => max)).toEqual([0, 0]);
    const free = saleThings(model.entries(), { catalog: SHOP_CATALOG, needed: NO_NEEDED_ITEMS });
    expect(free.every(({ entry, max }) => max === entry.qty)).toBe(true);
  });

  it('quick picks take a kind, never rare things, upgrades or a matter of taste', () => {
    const picked = (kind: SaleKind, from = things, over = {}) =>
      from
        .filter((thing) => isOfKind(thing, kind, { ...context, ...over }))
        .map(({ item }) => item.id);
    expect(picked('materials')).toEqual(['item.pelt', 'item.silk', 'item.silk']);
    expect(picked('junk')).toEqual(['item.pelt']);
    // The cap is worse than the hood, the robe is for another class; the club has nothing to compare with.
    expect(picked('worse')).toEqual(['item.cap', 'item.robe']);
    expect(picked('draughts')).toEqual(['item.draught']);
    const mace = bagOf([['club', 1]], { right_hand: 'swift_mace' });
    const clubs = saleThings(mace.entries(), context);
    // Stronger but slower: the player decides.
    expect(picked('worse', clubs, goods(mace))).toEqual([]);
  });

  it('goes as one request with the total the server counts', () => {
    const lines = things.filter(({ max }) => max > 0).map((thing) => lineOf(thing, 1));
    const request = saleRequest(lines);
    expect(request?.lines).toHaveLength(8);
    expect(request?.total).toBe(saleValue(lines));
    expect(saleRequest([])).toBeNull();
  });
});

describe('rowStretch (a scrolling list ends in the middle of a row)', () => {
  const rows = (count: number, step: number, from = 0) =>
    Array.from({ length: count }, (_, index) => from + index * step);
  const cut = (tops: number[], height: number, edge: number) => {
    const extra = rowStretch(tops, height, edge);
    const last = tops.map((top, index) => top + index * extra).filter((top) => top < edge);
    return { extra, share: (edge - (last.at(-1) ?? 0)) / (height + extra) };
  };

  it('grows whole rows until the last one is cut in half', () => {
    // Seven whole rows of the large room.
    const { extra, share } = cut(rows(12, 64, 30), 60, 30 + 7 * 64);
    expect(extra).toBeGreaterThan(0);
    expect(share).toBeGreaterThanOrEqual(0.35);
    expect(share).toBeLessThanOrEqual(0.65);
  });

  it('leaves a list alone that is cut well or fits', () => {
    expect(rowStretch(rows(12, 64), 60, 7 * 64 + 30)).toBe(0);
    expect(rowStretch(rows(3, 64), 60, 400)).toBe(0);
    expect(rowStretch([], 0, 400)).toBe(0);
  });
});
