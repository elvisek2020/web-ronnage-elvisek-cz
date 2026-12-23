/**
 * M6 (docs/milestones/M6-UI.md §9): the right column of the trade window: the bag with the sale
 * prices, the worn pieces with the affected place lit, and „Prodat haraburdí“. The cells are made
 * once and updated, so focus, scroll and a double click survive every change.
 */
import type { ItemCatalog, ItemCatalogEntry } from '@ronnage/content-schema';
import type { Translate } from '../../i18n/translator';
import { bagSlotKey, equipSlotKey, type InventoryModel } from '../../inventory/inventory-model';
import { catalogItem } from '../../inventory/item-catalog';
import { rarityColor } from '../../inventory/loot-model';
import type { NeededItems } from '../../npc/contracts';
import type { JunkOffer } from '../../shop/shop-desk';
import { WORN_ORDER } from '../../shop/shop-model';
import { EQUIP_SLOT_ICONS, itemIcon } from '../inventory/item-icons';
import {
  bindShort,
  coin,
  emptySlot,
  h,
  itemSlot,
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
  /** The haraburdí of the bag, null = none. */
  junk: JunkOffer | null;
}

export interface BagColumn {
  readonly element: HTMLElement;
  readonly grid: HTMLElement;
  readonly cells: readonly HTMLButtonElement[];
  readonly junkButton: HTMLButtonElement;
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
  const count = h('span', 'shop-bag__count');
  const prices = h(
    'button',
    'rl-filter',
    { type: 'button', title: t('ui.shop.prices_tip'), 'aria-pressed': false },
    t('ui.shop.prices'),
  );
  const worn = h('ul', 'shop-worn__row');
  const junkLabel = h('span');
  const junkSum = h('span', 'rl-btn__amount');
  const junkButton = textButton('iron', options.openSale, junkLabel, junkSum);
  junkButton.classList.add('shop-junk');

  const element = h(
    'div',
    'shop-col shop-bag',
    {},
    h('div', 'shop-bag__head', {}, h('h3', '', {}, t('ui.shop.bag')), count, prices),
    grid,
    h('div', 'shop-worn', {}, h('h4', '', {}, t('ui.shop.worn_row')), worn),
    h('div', 'shop-bag__foot', {}, junkButton),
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
    junkButton,
    setPrices,
    columns: () => getComputedStyle(grid).gridTemplateColumns.split(' ').length,
    update({ picked, fresh, target, junk }) {
      setText(
        count,
        t('ui.inventory.slots_used', { used: model.usedBagSlots, total: cells.length }),
      );
      let roving = -1;
      cells.forEach((cell, index) => {
        drawCell(cell, index);
        const id = model.at(bagSlotKey(index))?.instanceId ?? null;
        const selected = id !== null && id === picked;
        cell.setAttribute('aria-selected', String(selected));
        cell.classList.toggle('is-fresh', id !== null && id === fresh);
        if (selected || (roving < 0 && picked === null && id !== null)) roving = index;
      });
      cells.forEach((cell, index) => (cell.tabIndex = index === Math.max(roving, 0) ? 0 : -1));
      drawWorn(target);
      // Gold only for a sum that is ready; else the button just opens the list to choose from.
      const ready = junk !== null && junk.sum > 0;
      const words = junk === null ? 'junk_none' : ready ? 'junk' : 'junk_review';
      setText(junkLabel, t(`ui.shop.${words}`));
      setKids(
        junkSum,
        ready
          ? [coin(), h('span', '', {}, num(junk.sum))]
          : junk && t('ui.shop.pieces', { count: junk.count }),
      );
      junkButton.classList.toggle('is-quiet', junk !== null && !ready);
      setOff(junkButton, junk === null);
      fade();
    },
  };
}
