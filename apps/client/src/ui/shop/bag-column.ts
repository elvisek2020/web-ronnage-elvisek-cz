/**
 * M6 (docs/milestones/M6-UI.md §9): the right column of the trade window: the bag with the sale
 * prices, the worn pieces with the affected place lit, and the button of the sale list. The cells are made
 * once and updated, so focus, scroll and a double click survive every change. M4.18: every thing has a tick
 * in its corner (on hover and focus, on all of them while the list is open) that takes it into the list.
 */
import type { ItemCatalog, ItemCatalogEntry } from '@ronnage/content-schema';
import type { Translate } from '../../i18n/translator';
import { bagSlotKey, equipSlotKey, type InventoryModel } from '../../inventory/inventory-model';
import { catalogItem } from '../../inventory/item-catalog';
import { rarityColor } from '../../inventory/loot-model';
import type { NeededItems } from '../../npc/contracts';
import type { SaleMark, SaleOffer } from '../../shop/shop-desk';
import { WORN_ORDER } from '../../shop/shop-model';
import { EQUIP_SLOT_ICONS, itemIcon } from '../inventory/item-icons';
import {
  bindShort,
  coin,
  emptySlot,
  h,
  itemSlot,
  lineIcon,
  num,
  questMark,
  scrollFade,
  setKids,
  setOff,
  setRarity,
  setText,
  textButton,
} from '../ledger';

export interface BagColumnOptions {
  t: Translate;
  catalog: ItemCatalog;
  model: InventoryModel;
  needed: NeededItems;
  openSale: () => void;
}

export interface BagState {
  /** Selected instance. */
  picked: string | null;
  fresh: string | null;
  /** Place of the body the thing on the leaf would go to. */
  target: string | null;
  sale: SaleOffer;
  /** Marks of the open sale list by instance, null = closed. */
  marks: ReadonlyMap<string, SaleMark> | null;
}

export interface BagColumn {
  readonly element: HTMLElement;
  readonly grid: HTMLElement;
  readonly cells: readonly HTMLButtonElement[];
  readonly saleButton: HTMLButtonElement;
  update(state: BagState): void;
  /** Sale prices of every cell (pill „Ceny“; `Alt` does the same while held). */
  setPrices(on: boolean): void;
  /** Columns on screen now. */
  columns(): number;
}

export function createBagColumn(options: BagColumnOptions): BagColumn {
  const { t, catalog, model, needed } = options;
  const grid = h('div', 'shop-grid', {
    role: 'listbox',
    'aria-label': t('ui.shop.bag'),
    tabindex: -1,
    'data-ui-sound': 'off',
  });
  const cells = Array.from({ length: Math.max(model.bagSlots, 1) }, (_, index) => {
    const cell = h('button', 'shop-cell', {
      type: 'button',
      role: 'option',
      tabindex: -1,
      'data-index': index,
    });
    grid.append(cell);
    return cell;
  });
  const fade = scrollFade(grid);
  const fill = h('span', 'shop-bag__count');
  const prices = h(
    'button',
    'rl-filter',
    { type: 'button', title: t('ui.shop.prices_tip'), 'aria-pressed': false },
    t('ui.shop.prices'),
  );
  const worn = h('ul', 'shop-worn__row');
  const saleLabel = h('span');
  const saleSum = h('span', 'rl-btn__amount');
  const saleButton = textButton('iron', options.openSale, saleLabel, saleSum);
  saleButton.classList.add('shop-junk');
  saleButton.dataset.testid = 'sale-open';

  const element = h(
    'div',
    'shop-col shop-bag',
    {},
    h('div', 'shop-bag__head', {}, h('h3', '', {}, t('ui.shop.bag')), fill, prices),
    grid,
    h('div', 'shop-worn', {}, h('h4', '', {}, t('ui.shop.worn_row')), worn),
    h('div', 'shop-bag__foot', {}, saleButton),
  );

  const nameOf = (item: ItemCatalogEntry) => bindShort(t(item.nameKey));
  const drawn: string[] = [];

  function drawCell(cell: HTMLButtonElement, index: number): void {
    const entry = model.at(bagSlotKey(index));
    const sign = entry ? `${entry.instanceId}:${entry.qty}` : '';
    if (drawn[index] === sign) return;
    drawn[index] = sign;
    setOff(cell, !entry);
    if (!entry) {
      setKids(cell, emptySlot());
      cell.setAttribute('aria-label', t('ui.inventory.empty_slot'));
      return;
    }
    const item = catalogItem(catalog, entry.itemId);
    const total = (item?.sellPrice ?? 0) * entry.qty;
    const quest = needed.questFor(entry.itemId);
    setRarity(cell, rarityColor(catalog, item?.rarity ?? 'common'));
    setKids(
      cell,
      itemSlot(item ?? { id: entry.itemId, icon: 'junk' }, entry.qty),
      quest !== null && h('span', 'shop-cell__need', {}, questMark('side')),
      h('span', 'shop-cell__price', {}, total > 0 ? num(total) : '–'),
      total > 0 && h('span', 'shop-cell__tick', { title: t('ui.sale.mark') }, lineIcon('check')),
    );
    const label = [
      item ? nameOf(item) : entry.itemId,
      entry.qty > 1 ? t('ui.shop.pieces', { count: entry.qty }) : null,
      total > 0
        ? `${t('ui.shop.gain')} ${t('ui.common.gold', { amount: total })}`
        : t('ui.shop.unsellable'),
      quest === null ? null : t('ui.shop.why_quest', { quest }),
    ];
    cell.setAttribute('aria-label', label.filter((part) => part !== null).join(', '));
  }

  let wornSign = '';
  function drawWorn(target: string | null): void {
    const pieces = WORN_ORDER.map((slot) => ({ slot, entry: model.at(equipSlotKey(slot)) }));
    const sign = [target, ...pieces.map(({ entry }) => entry?.itemId ?? '')].join();
    if (sign === wornSign) return;
    wornSign = sign;
    setKids(
      worn,
      pieces.map(({ slot, entry }) => {
        const item = entry && catalogItem(catalog, entry.itemId);
        const words = `${t(`ui.inventory.slot.${slot}`)}: ${item ? nameOf(item) : t('ui.inventory.empty_slot')}`;
        const place = h(
          'li',
          slot === target ? 'is-target' : '',
          { title: words },
          item ? itemSlot(item) : emptySlot(itemIcon(EQUIP_SLOT_ICONS[slot], 'item-icon')),
          h('span', 'rl-sr', {}, words),
        );
        if (item) setRarity(place, rarityColor(catalog, item.rarity));
        return place;
      }),
    );
  }

  const setPrices = (on: boolean) => {
    grid.classList.toggle('is-prices', on);
    prices.setAttribute('aria-pressed', String(on));
  };
  prices.addEventListener('click', () => setPrices(!grid.classList.contains('is-prices')));

  return {
    element,
    grid,
    cells,
    saleButton,
    setPrices,
    columns: () => getComputedStyle(grid).gridTemplateColumns.split(' ').length,
    update({ picked, fresh, target, sale, marks }) {
      setText(
        fill,
        t('ui.inventory.slots_used', { used: model.usedBagSlots, total: cells.length }),
      );
      grid.classList.toggle('is-listing', marks !== null);
      if (marks) grid.setAttribute('aria-multiselectable', 'true');
      else grid.removeAttribute('aria-multiselectable');
      // While the list is open the arrows move only the focus: the cell under it stays in the tab order.
      const focused = marks ? cells.findIndex((cell) => cell === document.activeElement) : -1;
      let roving = focused;
      cells.forEach((cell, index) => {
        drawCell(cell, index);
        const id = model.at(bagSlotKey(index))?.instanceId ?? null;
        const mark = id === null ? undefined : marks?.get(id);
        const selected = marks ? (mark?.qty ?? 0) > 0 : id !== null && id === picked;
        cell.setAttribute('aria-selected', String(selected));
        cell.classList.toggle('is-in', marks !== null && selected);
        cell.classList.toggle('is-kept', (mark?.kept ?? null) !== null);
        // In the list: what its pieces bring, not the whole stack.
        const price = cell.querySelector('.shop-cell__price');
        const unit =
          catalogItem(catalog, model.at(bagSlotKey(index))?.itemId ?? '')?.sellPrice ?? 0;
        const pieces = (selected && mark?.qty) || (model.at(bagSlotKey(index))?.qty ?? 0);
        if (price && unit > 0) setText(price, num(unit * pieces));
        if (mark?.kept) cell.title = t(`ui.sale.${mark.kept}`);
        else cell.removeAttribute('title');
        cell.classList.toggle('is-fresh', id !== null && id === fresh);
        if (marks === null && selected) roving = index;
        else if (roving < 0 && picked === null && id !== null) roving = index;
      });
      cells.forEach((cell, index) => (cell.tabIndex = index === Math.max(roving, 0) ? 0 : -1));
      drawWorn(target);
      // Gold only for a sum that is ready; else the button just opens the list to choose from.
      const { count, sum, waiting } = sale;
      const words = count === 0 ? 'nothing' : waiting ? 'title' : 'open';
      setText(saleLabel, t(`ui.sale.${words}`));
      setKids(saleSum, count > 0 && sum > 0 && [coin(), h('span', '', {}, num(sum))]);
      saleButton.classList.toggle('is-quiet', count > 0 && sum === 0);
      setOff(saleButton, count === 0 || marks !== null);
      fade();
    },
  };
}
