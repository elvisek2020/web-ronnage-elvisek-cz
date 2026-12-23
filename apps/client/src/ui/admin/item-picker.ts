/**
 * M4.13 (docs/milestones/M4.13.md §5.3, docs/modules/client-admin.md): the item picker of „Dát
 * předmět…“ – a search field (combobox), category chips (a radio group with the number of matches),
 * the item list (icon, name in the rarity colour, classes, required level, rarity) and the
 * quantity. The rules are pure in `admin/item-picker-model.ts`.
 *
 * Keyboard: the focus starts in the search; ↑/↓, PageUp/PageDown and (with an empty search)
 * Home/End move in the list, Enter gives; Tab goes to the chips, where ←/→ (↑/↓, Home/End) change
 * the category. A double click on a row gives too. The chosen chip and the search text live in
 * `PickerMemory`, which the panel keeps while it stays open.
 */
import type { ItemCatalog } from '@ronnage/content-schema';
import { GM_GIVE_MAX_QTY } from '@ronnage/protocol';
import type { AdminText } from '../../admin/admin-model';
import {
  parseItemQty,
  pickerIndexAfterKey,
  pickerItems,
  pickerView,
  type PickerFilter,
  type PickerItem,
  type PickerView,
} from '../../admin/item-picker-model';
import type { Translate } from '../../i18n/translator';
import { rarityColor } from '../../inventory/loot-model';
import { itemArt } from '../art-icon';
import { el } from '../dom';
import { nextIndex } from '../overlay';
import { adminButton, adminInput, formField, labelFor, muted } from './admin-dom';
import './item-picker.css';

/** The last category and search text of the picker (kept while the admin panel stays open). */
export interface PickerMemory {
  filter: PickerFilter;
  search: string;
}

export interface ItemPickerOptions {
  t: Translate;
  catalog: ItemCatalog | null;
  memory: PickerMemory;
  /** The choice or the quantity changed (re-check the confirm button). */
  onChange: () => void;
  /** Enter in the search or the quantity, or a double click on a row. */
  onSubmit: () => void;
}

export interface ItemPicker {
  readonly element: HTMLElement;
  /** What keeps the confirm disabled, null when an item and a valid quantity are chosen. */
  missing(): AdminText | null;
  /** The chosen item and quantity, null while something is missing. */
  value(): { itemId: string; qty: number } | null;
}

/** One row: icon (a coin for the currency), name, classes, required level, rarity. */
function pickerRow(t: Translate, catalog: ItemCatalog | null, item: PickerItem): HTMLLIElement {
  const icon = itemArt(item.id, item.icon ?? 'junk', 'admin-pick__icon');
  const name = el('span', { className: 'admin-pick__name', text: item.name });
  name.style.setProperty('--rarity-color', rarityColor(catalog, item.rarity));
  return el(
    'li',
    {
      className: 'admin-pick__option',
      attrs: { role: 'option', 'data-item': item.id, 'aria-selected': 'false' },
    },
    icon,
    name,
    el('span', {
      className: 'admin-pick__classes',
      text: item.classes ? item.classes.map((id) => t(`${id}.name`)).join(', ') : '',
    }),
    el('span', {
      className: 'admin-pick__level',
      text: item.reqLevel > 1 ? t('ui.admin.picker.req_level', { level: item.reqLevel }) : '',
    }),
    el('span', {
      className: 'admin-pick__rarity',
      text:
        item.icon === null ? t('ui.admin.pick.currency') : t(`ui.inventory.rarity.${item.rarity}`),
    }),
  );
}

export function createItemPicker(options: ItemPickerOptions): ItemPicker {
  const { t, catalog, memory } = options;
  const all = pickerItems(catalog, t);

  const search = adminInput({
    type: 'text',
    autocomplete: 'off',
    spellcheck: 'false',
    role: 'combobox',
    'aria-autocomplete': 'list',
    'aria-expanded': 'true',
    'data-autofocus': '',
    'data-testid': 'admin-give-search',
    placeholder: t('ui.admin.pick.search_placeholder'),
  });
  search.value = memory.search;
  const list = el('ul', {
    className: 'admin-pick',
    attrs: {
      role: 'listbox',
      id: `${search.id}-list`,
      'aria-label': t('ui.admin.give_item'),
      'data-testid': 'admin-give-item',
    },
  });
  search.setAttribute('aria-controls', list.id);
  // A press on a row keeps the focus where it is (the search), so Enter and the arrows go on working.
  list.addEventListener('mousedown', (event) => event.preventDefault());

  // --- rows (built once, filtered by re-attaching) -------------------------------------------
  const rows = new Map<string, HTMLLIElement>();
  all.forEach((item, index) => {
    const row = pickerRow(t, catalog, item);
    row.setAttribute('id', `${list.id}-${index}`);
    row.addEventListener('click', () => select(item.id));
    row.addEventListener('dblclick', () => {
      select(item.id);
      options.onSubmit();
    });
    rows.set(item.id, row);
  });
  let view: PickerView = pickerView(all, 'all', '');
  let selected: PickerItem | null = null;

  // --- category chips (radio group, roving tabindex) ------------------------------------------
  const filters = view.chips.map((chip) => chip.filter);
  // A remembered category that this catalog does not have falls back to everything.
  if (!filters.includes(memory.filter)) memory.filter = 'all';
  const chips = view.chips.map(({ filter }) => {
    const count = el('span', { className: 'item-picker__count' });
    const node = adminButton('', () => pickFilter(filter), 'secondary', true);
    node.append(el('span', { text: t(`ui.admin.picker.${filter}`) }), count);
    node.setAttribute('role', 'radio');
    node.setAttribute('data-testid', 'admin-give-category');
    node.setAttribute('data-category', filter);
    return { filter, node, count };
  });
  const chipBar = el(
    'div',
    {
      className: 'admin__chips item-picker__chips',
      attrs: { role: 'radiogroup', 'aria-label': t('ui.admin.picker.categories') },
    },
    ...chips.map((chip) => chip.node),
  );
  chipBar.addEventListener('keydown', (event) => {
    const current = filters.indexOf(memory.filter);
    let next: number;
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        next = nextIndex(current, 1, filters.length);
        break;
      case 'ArrowLeft':
      case 'ArrowUp':
        next = nextIndex(current, -1, filters.length);
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = filters.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    const chip = chips[next];
    if (!chip) return;
    pickFilter(chip.filter);
    chip.node.focus();
  });

  // --- empty list -----------------------------------------------------------------------------
  const emptyText = muted('');
  const showAll = adminButton(
    t('ui.admin.picker.show_all'),
    () => {
      pickFilter('all');
      search.focus();
    },
    'secondary',
    true,
  );
  showAll.setAttribute('data-testid', 'admin-give-show-all');
  const empty = el('div', { className: 'item-picker__empty' }, emptyText, showAll);
  empty.setAttribute('role', 'status');

  // --- quantity -------------------------------------------------------------------------------
  const qty = adminInput(
    { type: 'number', min: '1', step: '1', inputmode: 'numeric', 'data-testid': 'admin-give-qty' },
    true,
  );
  /** What the staff member typed; a single-piece item shows 1 without losing it. */
  let typedQty = '1';
  const qtyLabel = labelFor('', qty);
  const qtyNote = muted(t('ui.admin.picker.qty_single'));
  qtyNote.setAttribute('id', `${qty.id}-note`);
  const paintQty = () => {
    const max = selected?.maxQty ?? GM_GIVE_MAX_QTY;
    const single = max === 1;
    qtyLabel.textContent = t('ui.admin.picker.qty', { max });
    qty.setAttribute('max', String(max));
    qty.disabled = single;
    qty.value = single ? '1' : typedQty;
    qtyNote.hidden = !single;
    if (single) qty.setAttribute('aria-describedby', qtyNote.id);
    else qty.removeAttribute('aria-describedby');
  };

  const paintSelection = () => {
    for (const item of view.items) {
      const row = rows.get(item.id);
      if (!row) continue;
      const on = item === selected;
      row.classList.toggle('admin-pick__option--selected', on);
      row.setAttribute('aria-selected', String(on));
      if (on) row.scrollIntoView?.({ block: 'nearest' });
    }
    const active = selected ? rows.get(selected.id) : undefined;
    if (active) search.setAttribute('aria-activedescendant', active.id);
    else search.removeAttribute('aria-activedescendant');
    paintQty();
    options.onChange();
  };
  const select = (id: string) => {
    selected = view.items.find((item) => item.id === id) ?? selected;
    paintSelection();
  };
  const fill = () => {
    view = pickerView(all, memory.filter, search.value);
    chips.forEach((chip, index) => {
      const matches = view.chips[index]?.matches ?? 0;
      const on = chip.filter === memory.filter;
      chip.count.textContent = String(matches);
      chip.node.setAttribute('aria-checked', String(on));
      chip.node.setAttribute('tabindex', on ? '0' : '-1');
      chip.node.classList.toggle('item-picker__chip--empty', matches === 0);
      chip.node.setAttribute(
        'aria-label',
        `${t(`ui.admin.picker.${chip.filter}`)}, ${t('ui.admin.picker.count', { count: matches })}`,
      );
    });
    list.replaceChildren(
      ...view.items.flatMap((item) => {
        const row = rows.get(item.id);
        return row ? [row] : [];
      }),
    );
    if (!selected || !view.items.includes(selected)) selected = view.items[0] ?? null;
    const none = view.items.length === 0;
    list.hidden = none;
    empty.hidden = !none;
    showAll.hidden = view.elsewhere === 0;
    emptyText.textContent = none
      ? t(view.elsewhere > 0 ? 'ui.admin.picker.no_match' : 'ui.admin.give_no_match')
      : '';
    paintSelection();
  };
  function pickFilter(filter: PickerFilter) {
    memory.filter = filter;
    fill();
  }

  search.addEventListener('input', () => {
    memory.search = search.value;
    fill();
  });
  search.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      options.onSubmit();
      return;
    }
    if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
    const index = selected ? view.items.indexOf(selected) : -1;
    const next = pickerIndexAfterKey(event.key, index, view.items.length, search.value === '');
    if (next === null) return;
    event.preventDefault();
    const item = view.items[next];
    if (item) select(item.id);
  });
  qty.addEventListener('input', () => {
    typedQty = qty.value;
    options.onChange();
  });
  qty.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    options.onSubmit();
  });

  const element = el(
    'div',
    { className: 'item-picker' },
    formField(t('ui.admin.give_search'), search),
    chipBar,
    el('div', { className: 'admin-pick__box' }, list, empty),
    el('div', { className: 'item-picker__qty' }, qtyLabel, qty, qtyNote),
  );
  fill();

  return {
    element,
    missing() {
      if (!selected) return { key: 'ui.admin.confirm_needs.item' };
      return parseItemQty(qty.value, selected) === null
        ? { key: 'ui.admin.invalid_number', params: { min: 1, max: selected.maxQty } }
        : null;
    },
    value() {
      if (!selected) return null;
      const amount = parseItemQty(qty.value, selected);
      return amount === null ? null : { itemId: selected.id, qty: amount };
    },
  };
}
