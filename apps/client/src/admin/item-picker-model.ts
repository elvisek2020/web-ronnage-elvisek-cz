/**
 * M4.13 (docs/milestones/M4.13.md §5.3, docs/modules/client-admin.md): the pure model of the item
 * picker of „Dát předmět…“. Categories derive from the item catalog (`type`, `slot`), so a new
 * item needs no extra content; the search ignores case and diacritics and every word must match
 * the name or the id; quantities stay inside the item's stack. The server checks everything again.
 */
import { RARITIES, type ItemCatalog, type ItemCatalogEntry } from '@ronnage/content-schema';
import { GM_GIVE_MAX_QTY } from '@ronnage/protocol';
import { parseWholeNumber, searchKey } from './admin-model';

/** Categories in the order of the chips and of the list. */
export const PICKER_CATEGORIES = [
  'weapon',
  'off_hand',
  'head',
  'chest',
  'legs',
  'hands',
  'feet',
  'consumable',
  'material',
  'other',
] as const;
export type PickerCategory = (typeof PICKER_CATEGORIES)[number];
/** What a chip selects: one category or everything. */
export type PickerFilter = PickerCategory | 'all';

export interface PickerItem {
  id: string;
  /** Translated name. */
  name: string;
  rarity: string;
  /** The item's icon id (`ITEM_ICONS`), null for the currency (drawn as a coin). */
  icon: string | null;
  category: PickerCategory;
  reqLevel: number;
  /** Class ids that may equip it, null = every class (or no equipment). */
  classes: readonly string[] | null;
  /** Most pieces one `give` can carry (stack size, `GM_GIVE_MAX_QTY`). */
  maxQty: number;
  /** Search keys (lower case, no diacritics). */
  nameKey: string;
  idKey: string;
}

/** The one category of a catalog item. */
export function pickerCategoryOf(item: Pick<ItemCatalogEntry, 'type' | 'slot'>): PickerCategory {
  switch (item.type) {
    case 'weapon':
    case 'consumable':
    case 'material':
      return item.type;
    case 'armor':
      switch (item.slot) {
        case 'left_hand':
          return 'off_hand';
        case 'head':
        case 'chest':
        case 'legs':
        case 'hands':
        case 'feet':
          return item.slot;
        default:
          return 'other';
      }
    default:
      return 'other';
  }
}

const categoryRank = (category: PickerCategory) => PICKER_CATEGORIES.indexOf(category);
const rarityRank = (rarity: string) => (RARITIES as readonly string[]).indexOf(rarity);

/**
 * Every item of the catalog plus the currency, in list order: category, required level, rarity,
 * name (Czech collation).
 */
export function pickerItems(
  catalog: ItemCatalog | null,
  t: (key: string, params?: Record<string, string | number>) => string,
): PickerItem[] {
  if (!catalog) return [];
  const all = Object.values(catalog.items).map((item): PickerItem => {
    const name = t(item.nameKey);
    return {
      id: item.id,
      name,
      rarity: item.rarity,
      icon: item.icon,
      category: pickerCategoryOf(item),
      reqLevel: item.reqLevel,
      classes: item.classes && item.classes.length > 0 ? item.classes : null,
      maxQty: Math.max(1, Math.min(item.maxStack, GM_GIVE_MAX_QTY)),
      nameKey: searchKey(name),
      idKey: searchKey(item.id),
    };
  });
  const currencyName = t(catalog.currency.nameKey);
  all.push({
    id: catalog.currency.id,
    name: currencyName,
    rarity: 'common',
    icon: null,
    category: 'other',
    reqLevel: 1,
    classes: null,
    maxQty: GM_GIVE_MAX_QTY,
    nameKey: searchKey(currencyName),
    idKey: searchKey(catalog.currency.id),
  });
  return all.sort(
    (a, b) =>
      categoryRank(a.category) - categoryRank(b.category) ||
      a.reqLevel - b.reqLevel ||
      rarityRank(a.rarity) - rarityRank(b.rarity) ||
      a.name.localeCompare(b.name, 'cs', { sensitivity: 'base' }),
  );
}

/** Every word of `query` is part of the name or of the id („hul kost“, „item.oak“). */
export function matchesQuery(item: Pick<PickerItem, 'nameKey' | 'idKey'>, query: string): boolean {
  return searchKey(query)
    .split(/\s+/u)
    .every((word) => item.nameKey.includes(word) || item.idKey.includes(word));
}

export interface PickerView {
  /** `all` first, then every category that has items, with the number of matches of the search. */
  chips: { filter: PickerFilter; matches: number }[];
  /** The rows of the active chip that match the search. */
  items: PickerItem[];
  /** Matches outside the active chip (offer „Hledat ve všech kategoriích“ when `items` is empty). */
  elsewhere: number;
}

export function pickerView(
  all: readonly PickerItem[],
  filter: PickerFilter,
  query: string,
): PickerView {
  const matching = all.filter((item) => matchesQuery(item, query));
  const items = filter === 'all' ? matching : matching.filter((item) => item.category === filter);
  const present = new Set(all.map((item) => item.category));
  return {
    chips: [
      { filter: 'all', matches: matching.length },
      ...PICKER_CATEGORIES.filter((category) => present.has(category)).map((category) => ({
        filter: category,
        matches: matching.filter((item) => item.category === category).length,
      })),
    ],
    items,
    elsewhere: matching.length - items.length,
  };
}

/** Quantity typed for `item` (1 – its `maxQty`), null when invalid. */
export function parseItemQty(text: string, item: Pick<PickerItem, 'maxQty'>): number | null {
  return parseWholeNumber(text, 1, item.maxQty);
}

/** Rows one PageUp / PageDown moves. */
export const PICKER_PAGE_ROWS = 7;

/**
 * Selected row after a key in the search field, null when the key is not a list key. Home/End move
 * in the list only while the search is empty (else they move the caret). No wrap-around.
 */
export function pickerIndexAfterKey(
  key: string,
  index: number,
  count: number,
  searchEmpty: boolean,
): number | null {
  const clamp = (value: number) => Math.min(count - 1, Math.max(0, value));
  if (count <= 0) return null;
  switch (key) {
    case 'ArrowDown':
      return clamp(index + 1);
    case 'ArrowUp':
      return clamp(index - 1);
    case 'PageDown':
      return clamp(index + PICKER_PAGE_ROWS);
    case 'PageUp':
      return clamp(index - PICKER_PAGE_ROWS);
    case 'Home':
      return searchEmpty ? 0 : null;
    case 'End':
      return searchEmpty ? count - 1 : null;
    default:
      return null;
  }
}
