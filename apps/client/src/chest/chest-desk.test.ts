import { describe, expect, it, vi } from 'vitest';
import { bagOf, SHOP_CATALOG as catalog, uid } from '../shop/shop-fixture';
import { ChestDesk } from './chest-desk';
import { chestsOf, thingsIn } from './chest-fixture';
import type { ChestRequest } from './chest-net';

function setup({
  bag = [
    ['pelt', 9],
    ['club', 1],
    ['draught', 4],
  ] as Parameters<typeof bagOf>[0],
  chests = chestsOf(
    [
      ['pelt', 7],
      ['vest', 1],
    ],
    [['silk', 5]],
    { gold: 100 },
  ),
  level = 5,
  gold = 386,
  bagSlots = 6,
  quest = null as string | null,
} = {}) {
  const asked: ChestRequest[] = [];
  const moved: string[] = [];
  const way = new Set<string>();
  const model = bagOf(bag, {}, gold, bagSlots);
  const coins = vi.fn();
  const desk = new ChestDesk({
    catalog,
    bag: model,
    needed: { questFor: (id) => (id === quest ? 'Kůže pro tábor' : null), pieces: () => 2 },
    level: () => level,
    ask: (request) => asked.push(request) > 0,
    moveInBag: (from, to) => moved.push(`${from} ${to}`),
    carries: (id) => way.has(id),
    wordsOf: ({ id }) => [id],
    changed: () => {},
    coins,
  });
  desk.open(chests);
  const last = () => asked.at(-1);
  return { desk, asked, last, moved, way, model, coins };
}
const line = (id: number, qty: number, to?: string) => ({
  instanceId: uid(id),
  qty,
  ...(to !== undefined && { to }),
});
const own = (id: number, slot: string) => ({ instanceId: uid(id), slot });

describe('the open window of the chests, without a page', () => {
  it('a thing goes over whole, by half, or as much as the leaf says', () => {
    const { desk, asked } = setup();
    desk.transfer('bag', uid(1));
    desk.transfer('bag', uid(1), 'half');
    desk.choose({ side: 'chest', id: uid(100) });
    expect(desk.page).toMatchObject({ kind: 'thing', side: 'chest', max: 7, blocked: null });
    expect(desk.qty).toBe(7);
    desk.setQty(99);
    expect(desk.qty).toBe(7);
    desk.setQty(3);
    desk.act();
    expect(asked).toEqual([
      { kind: 'put', chest: 'own', lines: [line(1, 9)] },
      { kind: 'put', chest: 'own', lines: [line(1, 4)] },
      { kind: 'take', chest: 'own', lines: [line(100, 3)] },
    ]);
  });

  it('only what fits goes; a full side says so and nothing is asked', () => {
    const full = chestsOf(
      [
        ['pelt', 995],
        ['vest', 1],
      ],
      [],
      { slots: 2 },
    );
    const { desk, asked } = setup({ chests: full });
    desk.transfer('bag', uid(1));
    expect(asked).toEqual([{ kind: 'put', chest: 'own', lines: [line(1, 4)] }]);
    desk.choose({ side: 'bag', id: uid(2) });
    expect(desk.page).toMatchObject({ max: 0, blocked: { key: 'ui.chest.chest_full' } });
    desk.act();
    expect(desk.note).toEqual({ text: { key: 'ui.chest.chest_full' }, bad: true });
    expect(asked).toHaveLength(1);
    const tight = setup({ bagSlots: 3 });
    tight.desk.transfer('chest', uid(101));
    expect(tight.desk.note?.text.key).toBe('ui.chest.bag_full');
    // The pelts still have a stack to go to.
    tight.desk.transfer('chest', uid(100));
    expect(tight.asked).toHaveLength(1);
  });

  it('below the level nothing goes into the shared chest by any way, everything comes out', () => {
    const { desk, asked } = setup({ level: 4 });
    expect(desk.rule).toBeNull();
    desk.setTab('shared');
    const rule = { key: 'error.chest.level_too_low', params: { level: 5 } };
    expect(desk.rule).toEqual(rule);
    desk.transfer('bag', uid(1));
    expect(desk.note).toEqual({ text: rule, bad: true });
    desk.choose({ side: 'bag', id: uid(1) });
    expect(desk.page).toMatchObject({ blocked: { key: 'ui.chest.from_level' } });
    desk.quick('materials');
    desk.drop(own(1, 'bag:0'), { side: 'shared', slot: 'chest:3' }, 'all');
    desk.drop(own(1, 'bag:0'), { side: 'shared', slot: null }, 'all');
    // Trading places with something of the bag would put it in.
    desk.drop(own(200, 'chest:0'), { side: 'bag', slot: 'bag:1' }, 'all');
    desk.choose({ side: 'gold' });
    desk.setGold(50);
    desk.moveGold('put');
    expect(asked).toEqual([]);
    desk.moveGold('take');
    desk.transfer('chest', uid(200));
    desk.drop(own(200, 'chest:0'), { side: 'bag', slot: 'bag:4' }, 'all');
    expect(asked.map(({ kind }) => kind)).toEqual(['take', 'take', 'take']);
  });

  it('drops: to a place, a trade only whole, inside the chest, inside the bag, to a tab', () => {
    const { desk, last, moved } = setup();
    desk.drop(own(1, 'bag:0'), { side: 'own', slot: 'chest:4' }, 'half');
    expect(last()).toEqual({ kind: 'put', chest: 'own', lines: [line(1, 4, 'chest:4')] });
    desk.drop(own(1, 'bag:0'), { side: 'own', slot: 'chest:1' }, 'half');
    expect(last()).toEqual({ kind: 'put', chest: 'own', lines: [line(1, 9, 'chest:1')] });
    desk.drop(own(100, 'chest:0'), { side: 'own', slot: 'chest:3' }, 'half');
    expect(last()).toEqual({ kind: 'move', chest: 'own', from: 'chest:0', to: 'chest:3', qty: 3 });
    desk.drop(own(100, 'chest:0'), { side: 'own', slot: 'chest:1' }, 'half');
    expect(last()).toEqual({ kind: 'move', chest: 'own', from: 'chest:0', to: 'chest:1' });
    desk.drop(own(1, 'bag:0'), { side: 'bag', slot: 'bag:5' }, 'half');
    expect(moved).toEqual(['bag:0 bag:5']);
    const before = last();
    desk.drop(own(1, 'bag:0'), { side: 'bag', slot: null }, 'all');
    desk.drop(own(1, 'bag:0'), { side: 'bag', slot: 'bag:0' }, 'all');
    // Something else lies there by now.
    desk.drop(own(77, 'bag:0'), { side: 'own', slot: 'chest:4' }, 'all');
    expect([last(), moved.length]).toEqual([before, 1]);
    desk.drop(own(1, 'bag:0'), { side: 'shared', slot: null }, 'all');
    expect([desk.tab, last()]).toEqual([
      'shared',
      { kind: 'put', chest: 'shared', lines: [line(1, 9)] },
    ]);
  });

  it('nothing on its way moves a second time', () => {
    const { desk, asked, way } = setup();
    way.add(uid(1));
    desk.transfer('bag', uid(1));
    desk.drop(own(1, 'bag:0'), { side: 'own', slot: 'chest:4' }, 'all');
    desk.choose({ side: 'bag', id: uid(1) });
    expect(desk.page).toMatchObject({ waits: true });
    expect(asked).toEqual([]);
  });

  it('money: only what is there, the number starts anew when it has moved', () => {
    const { desk, asked, coins } = setup({ gold: 60 });
    desk.setTab('shared');
    desk.choose({ side: 'gold' });
    desk.moveGold('put');
    desk.setGold(80);
    expect(desk.page).toMatchObject({
      purse: 60,
      stored: 100,
      put: { key: 'ui.chest.gold_short' },
      take: null,
    });
    desk.act();
    expect(asked).toEqual([]);
    desk.setGold(1e9);
    expect(desk.gold).toBe(100);
    desk.moveGold('take');
    expect(asked).toEqual([{ kind: 'take', chest: 'shared', lines: [], gold: 100 }]);
    desk.settled(asked[0]!, null);
    expect([desk.gold, coins.mock.calls.length]).toEqual([0, 1]);
    desk.settled(asked[0]!, { key: 'x' });
    expect([desk.note?.text.key, coins.mock.calls.length]).toEqual(['x', 1]);
  });

  it('money from the own chest: the shared one opens with it, and it can be stored there at once', () => {
    const { desk, asked } = setup({ gold: 60 });
    desk.choose({ side: 'bag', id: uid(1) });
    desk.choose({ side: 'gold' });
    expect([desk.tab, desk.chest]).toEqual(['shared', 'shared']);
    expect(desk.page).toMatchObject({ kind: 'gold', purse: 60, stored: 100, put: null });
    desk.setGold(60);
    desk.act();
    expect(asked).toEqual([{ kind: 'put', chest: 'shared', lines: [], gold: 60 }]);
  });

  it('the two quick buttons: a whole batch, what quests want stays, what has no place is said', () => {
    const { desk, last } = setup({ quest: 'item.pelt' });
    desk.quick('materials');
    expect(last()).toEqual({ kind: 'put', chest: 'own', lines: [line(1, 7)] });
    desk.quick('stacks');
    expect(last()).toEqual({ kind: 'put', chest: 'own', lines: [line(1, 7)] });
    const full = setup({ chests: chestsOf([['pelt', 999]], [], { slots: 1 }) });
    full.desk.quick('stacks');
    expect([full.asked, full.desk.note?.text.key]).toEqual([[], 'ui.chest.chest_full']);
  });

  it('a pick goes with its thing, survives another tab only from the bag, and news glow', () => {
    const { desk, model } = setup();
    desk.choose({ side: 'bag', id: uid(1) });
    desk.setTab('shared');
    expect(desk.pick).not.toBeNull();
    desk.setTab('own');
    desk.choose({ side: 'chest', id: uid(100) });
    desk.setTab('bag');
    expect([desk.pick !== null, desk.chest]).toEqual([true, 'own']);
    desk.setTab('shared');
    expect(desk.pick).toBeNull();
    desk.choose({ side: 'bag', id: uid(2) });
    expect(desk.fresh.size).toBe(0);
    model.applyDelta({ revision: 2, reason: 'chest_put', upserted: [], removed: ['bag:1'] });
    const [club] = thingsIn(1, [null, null, ['club', 1]]);
    desk.delta({
      chest: 'shared',
      revision: 2,
      upserted: [{ ...club!, instanceId: uid(2) }],
      removed: [],
      mine: true,
    });
    expect([desk.pick, [...desk.fresh], desk.note]).toEqual([null, [uid(2)], null]);
    desk.delta({ chest: 'shared', revision: 3, upserted: [], removed: [], mine: false });
    expect(desk.note).toEqual({ text: { key: 'ui.chest.changed_elsewhere' }, bad: false });
  });

  it('what waited is looked at again: gone things fall out, full = refused', () => {
    const { desk } = setup({ chests: chestsOf([['vest', 1]], [], { slots: 2 }) });
    const put = (...lines: ReturnType<typeof line>[]): ChestRequest => ({
      kind: 'put',
      chest: 'own',
      lines,
    });
    expect(desk.check(put(line(1, 20), line(66, 1), line(2, 1)))).toEqual({
      request: put(line(1, 9)),
    });
    expect(desk.check(put(line(66, 1)))).toEqual({ why: null });
    const full = setup({ chests: chestsOf([['vest', 1]], [], { slots: 1 }) });
    expect(full.desk.check(put(line(2, 1)))).toEqual({ why: { key: 'ui.chest.chest_full' } });
    expect(desk.check({ kind: 'move', chest: 'own', from: 'chest:1', to: 'chest:0' })).toEqual({
      why: null,
    });
    const sort: ChestRequest = { kind: 'sort', chest: 'own' };
    expect(desk.check(sort)).toEqual({ request: sort });
  });

  it('a search counts on both chests and in the bag', () => {
    const { desk } = setup();
    expect([desk.hits('own'), desk.hit('item.pelt')]).toEqual([null, null]);
    desk.search('pelt');
    expect([desk.hits('own'), desk.hits('shared'), desk.hits('bag')]).toEqual([1, 0, 1]);
    expect([desk.hit('item.pelt'), desk.hit('item.club')]).toEqual([true, false]);
  });
});
