import { describe, expect, it } from 'vitest';
import { SHOP_CATALOG as catalog, uid } from '../shop/shop-fixture';
import { thingsIn } from './chest-fixture';
import { finder, fitting, halfOf, quickPick, roomFor } from './chest-rules';

const NOBODY = { catalog, needed: { questFor: () => null } };
const shelf = (slots: number, ...things: Parameters<typeof thingsIn>[1][number][]) => ({
  slots,
  entries: thingsIn(200, things),
});
/** The bag of these tests: the same things under places of the bag. */
const bag = (...things: Parameters<typeof thingsIn>[1][number][]) =>
  thingsIn(1, things).map((entry) => ({ ...entry, slot: entry.slot.replace('chest', 'bag') }));

describe('what the window of the chests works out itself', () => {
  it('half of a stack is at least one piece', () => {
    expect([1, 2, 3, 9].map(halfOf)).toEqual([1, 1, 1, 4]);
  });

  it('room = what stacks still take and the free places; things above the size take nothing', () => {
    const chest = shelf(3, ['pelt', 990], ['club', 1], null, ['pelt', 1]);
    expect(roomFor(chest, 'item.pelt', catalog)).toBe(9 + 999);
    expect(roomFor(chest, 'item.club', catalog)).toBe(1);
    expect(roomFor(shelf(2, ['pelt', 999], ['club', 1]), 'item.pelt', catalog)).toBe(0);
  });

  it('„Uložit suroviny“ takes materials only and leaves what quests want in the first stacks', () => {
    const things = bag(['pelt', 5], ['club', 1], ['silk', 3], ['pelt', 4], ['draught', 2]);
    expect(quickPick('materials', things, shelf(6), NOBODY)).toEqual({
      lines: [
        { instanceId: uid(1), qty: 5 },
        { instanceId: uid(3), qty: 3 },
        { instanceId: uid(4), qty: 4 },
      ],
      left: 0,
    });
    const needed = {
      questFor: (id: string) => (id === 'item.pelt' ? 'Kůže' : null),
      pieces: () => 6,
    };
    expect(quickPick('materials', things, shelf(6), { catalog, needed }).lines).toEqual([
      { instanceId: uid(3), qty: 3 },
      { instanceId: uid(4), qty: 3 },
    ]);
    // Without a number everything of the kind stays.
    expect(
      quickPick('materials', things, shelf(6), { catalog, needed: { questFor: needed.questFor } })
        .lines,
    ).toEqual([{ instanceId: uid(3), qty: 3 }]);
  });

  it('„Doplnit hromádky“ takes what lies there already, draughts too, and says what has no place', () => {
    const things = bag(['draught', 5], ['pelt', 5], ['silk', 5], ['club', 1]);
    const full = shelf(3, ['draught', 990], ['pelt', 998], ['club', 1]);
    expect(quickPick('stacks', things, full, NOBODY)).toEqual({
      lines: [{ instanceId: uid(1), qty: 5 }],
      left: 1,
    });
  });

  it('what waited goes as far as it is still there and fits, in its order', () => {
    const from = bag(['pelt', 3], ['club', 1], ['vest', 1]);
    const ask = [1, 2, 3, 9].map((id) => ({ instanceId: uid(id), qty: 5 }));
    expect(fitting(ask, from, shelf(2), catalog)).toEqual([
      { instanceId: uid(1), qty: 3 },
      { instanceId: uid(2), qty: 1 },
    ]);
  });

  it('a search needs every word, in any order and without diacritics', () => {
    const words = () => ['Léčivý lektvar', 'Spotřební'];
    const hits = (query: string) => finder(query, catalog, words)?.('item.draught');
    expect([hits('lektvar lec'), hits('LÉČ'), hits('lektvar mana')]).toEqual([true, true, false]);
    expect(finder('  ', catalog, words)).toBeNull();
    expect(finder('item.gone', catalog, words)?.('item.gone')).toBe(true);
  });
});
