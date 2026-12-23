import { existsSync, readFileSync } from 'node:fs';
import { itemCatalogOf, type ItemCatalog, type ItemCatalogSource } from '@ronnage/content-schema';
import { GM_GIVE_MAX_QTY } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { TEST_ITEM_CATALOG } from '../inventory/item-catalog';
import {
  matchesQuery,
  parseItemQty,
  PICKER_CATEGORIES,
  PICKER_PAGE_ROWS,
  pickerCategoryOf,
  pickerIndexAfterKey,
  pickerItems,
  pickerView,
} from './item-picker-model';

/** M4.13 (docs/milestones/M4.13.md §5.3): the rules of the item picker of „Dát předmět…“. */

const NAMES: Record<string, string> = {
  'item.test_club.name': 'Dubová hůl',
  'item.test_cap.name': 'Čapka',
  'item.test_draught.name': 'Léčivý lektvar',
  'currency.gold.name': 'Zlaťáky',
};
const t = (key: string) => NAMES[key] ?? key;
const all = pickerItems(TEST_ITEM_CATALOG, t);
const ids = (items: readonly { id: string }[]) => items.map((item) => item.id);

describe('categories', () => {
  it('derive from the type and the slot; anything unknown is „Ostatní“', () => {
    expect(pickerCategoryOf({ type: 'weapon', slot: 'right_hand' })).toBe('weapon');
    expect(pickerCategoryOf({ type: 'armor', slot: 'left_hand' })).toBe('off_hand');
    for (const slot of ['head', 'chest', 'legs', 'hands', 'feet'] as const) {
      expect(pickerCategoryOf({ type: 'armor', slot })).toBe(slot);
    }
    expect(pickerCategoryOf({ type: 'armor', slot: null })).toBe('other');
    expect(pickerCategoryOf({ type: 'consumable', slot: null })).toBe('consumable');
    expect(pickerCategoryOf({ type: 'material', slot: null })).toBe('material');
    expect(pickerCategoryOf({ type: 'trinket' as never, slot: null })).toBe('other');
  });

  it('list order: category, required level, rarity, name; the currency is last', () => {
    expect(ids(all)).toEqual([
      'item.test_club',
      'item.test_cap',
      'item.test_draught',
      'currency.gold',
    ]);
    const cap = TEST_ITEM_CATALOG.items['item.test_cap'];
    if (!cap) throw new Error('fixture');
    const catalog: ItemCatalog = {
      ...TEST_ITEM_CATALOG,
      items: Object.fromEntries(
        [
          { id: 'item.d', reqLevel: 5, rarity: 'common', nameKey: 'A' },
          { id: 'item.c', reqLevel: 1, rarity: 'rare', nameKey: 'A' },
          { id: 'item.b', reqLevel: 1, rarity: 'common', nameKey: 'Čepec' },
          { id: 'item.a', reqLevel: 1, rarity: 'common', nameKey: 'Cípal' },
        ].map((entry) => [entry.id, { ...cap, ...entry } as typeof cap]),
      ),
    };
    expect(ids(pickerItems(catalog, t)).slice(0, 4)).toEqual([
      'item.a',
      'item.b',
      'item.c',
      'item.d',
    ]);
    expect(pickerItems(null, t)).toEqual([]);
  });
});

describe('search', () => {
  it('ignores case and diacritics, matches name or id, every word must match', () => {
    const club = all[0];
    if (!club) throw new Error('fixture');
    for (const query of ['', '  ', 'hul', 'HŮL', 'dub hul', 'item.test_c', 'hul club']) {
      expect(matchesQuery(club, query), query).toBe(true);
    }
    expect(matchesQuery(club, 'hul lektvar')).toBe(false);
  });

  it('filters inside the chip, counts per chip and tells what is elsewhere', () => {
    const everything = pickerView(all, 'all', '');
    // Only categories with items get a chip.
    expect(everything.chips).toEqual([
      { filter: 'all', matches: 4 },
      { filter: 'weapon', matches: 1 },
      { filter: 'head', matches: 1 },
      { filter: 'consumable', matches: 1 },
      { filter: 'other', matches: 1 },
    ]);
    const heads = pickerView(all, 'head', 'hul');
    expect(heads.items).toEqual([]);
    expect(heads.elsewhere).toBe(1);
    // The chips stay, with their matches of the search.
    expect(heads.chips.map((chip) => chip.matches)).toEqual([1, 1, 0, 0, 0]);
    expect(pickerView(all, 'all', 'nic takového').elsewhere).toBe(0);
    expect(ids(pickerView(all, 'weapon', '').items)).toEqual(['item.test_club']);
  });
});

describe('quantity and keys', () => {
  it('stays inside the stack: 5 pieces of a weapon are refused', () => {
    const [club, , draught, gold] = all;
    if (!club || !draught || !gold) throw new Error('fixture');
    expect(parseItemQty('1', club)).toBe(1);
    expect(parseItemQty('5', club)).toBeNull();
    expect(parseItemQty('999', draught)).toBe(999);
    expect(parseItemQty('0', draught)).toBeNull();
    expect(parseItemQty(String(GM_GIVE_MAX_QTY + 1), gold)).toBeNull();
    expect(parseItemQty('', gold)).toBeNull();
  });

  it('↑/↓, pages, Home/End only with an empty search, no wrap-around', () => {
    expect(pickerIndexAfterKey('ArrowDown', 0, 20, false)).toBe(1);
    expect(pickerIndexAfterKey('ArrowDown', 19, 20, false)).toBe(19);
    expect(pickerIndexAfterKey('ArrowUp', 0, 20, false)).toBe(0);
    expect(pickerIndexAfterKey('PageDown', 2, 20, false)).toBe(2 + PICKER_PAGE_ROWS);
    expect(pickerIndexAfterKey('PageUp', 2, 20, false)).toBe(0);
    expect(pickerIndexAfterKey('End', 0, 20, true)).toBe(19);
    expect(pickerIndexAfterKey('Home', 5, 20, true)).toBe(0);
    expect(pickerIndexAfterKey('Home', 5, 20, false)).toBeNull();
    expect(pickerIndexAfterKey('End', 5, 20, false)).toBeNull();
    expect(pickerIndexAfterKey('ArrowDown', -1, 0, true)).toBeNull();
    expect(pickerIndexAfterKey('a', 0, 20, true)).toBeNull();
  });
});

const BUNDLE_URL = new URL('../../../../content/dist/content.bundle.json', import.meta.url);

describe.skipIf(!existsSync(BUNDLE_URL))('the real catalogue', () => {
  const bundle = JSON.parse(readFileSync(BUNDLE_URL, 'utf8')) as ItemCatalogSource & {
    i18n: { cs: Record<string, string> };
  };
  const real = pickerItems(itemCatalogOf(bundle), (key) => bundle.i18n.cs[key] ?? key);

  it('every item is in exactly one category besides „Vše“, none is missing', () => {
    const total = Object.keys(itemCatalogOf(bundle).items).length + 1;
    expect(real).toHaveLength(total);
    const seen = PICKER_CATEGORIES.flatMap((category) => ids(pickerView(real, category, '').items));
    expect(seen).toHaveLength(total);
    expect(new Set(seen).size).toBe(total);
    expect(pickerView(real, 'all', '').items).toHaveLength(total);
    // „Ostatní“ is the currency only: a new item type must get its own category.
    expect(ids(pickerView(real, 'other', '').items)).toEqual([itemCatalogOf(bundle).currency.id]);
  });

  it('„hul“ finds the staffs („hůl“)', () => {
    const found = pickerView(real, 'weapon', 'hul').items;
    expect(found.length).toBeGreaterThan(0);
    expect(found.some((item) => item.name.toLocaleLowerCase('cs').includes('hůl'))).toBe(true);
  });
});
