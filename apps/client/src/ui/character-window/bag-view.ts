/**
 * M4.14 (docs/milestones/M4.14.md §6.2): the bag of the character window – fill and money, the
 * 8 × n grid (it scrolls beyond five rows) and a row of fixed height with the actions of the
 * selected item, or how to use the items while nothing is selected. The action buttons are built once and only shown or hidden, so a keyboard user
 * never loses the focus because an answer of the server redrew the row.
 */
import type { ItemCatalog, ItemCatalogEntry } from '@ronnage/content-schema';
import type { HotbarEntry } from '@ronnage/protocol';
import type { Translate } from '../../i18n/translator';
import { whenTouch } from '../../input/touch-mode';
import { currencyAmountText } from '../../inventory/item-catalog';
import {
  bagSlotKey,
  type InventoryEntry,
  type InventoryModel,
} from '../../inventory/inventory-model';
import { rarityColor } from '../../inventory/loot-model';
import { actionsOf, type ItemAction, type TooltipText } from '../../inventory/tooltip-model';
import { itemArt } from '../art-icon';
import { button, el } from '../dom';
import type { DragLayer } from '../drag';
import { createSlotView, type SlotHooks, type SlotView } from './slot-view';
import { CHARACTER_WINDOW_TEST_IDS } from './types';

export interface BagSelection {
  entry: InventoryEntry;
  item: ItemCatalogEntry;
  /** The item is worn (else in the bag). */
  equipped: boolean;
  /** Bar entry of a usable bag item („Na lištu“), null = none. */
  barEntry: HotbarEntry | null;
  /** Why the character cannot put it on or use it, null = fine. */
  reason: TooltipText | null;
}

export interface BagViewOptions {
  t: Translate;
  catalog: ItemCatalog | null;
  hooks: SlotHooks;
  drag: DragLayer;
  /** An action button of the selected item was pressed. */
  act: (action: ItemAction | 'to_bar') => void;
}

export interface BagView {
  readonly element: HTMLElement;
  readonly slots: readonly SlotView[];
  /** The bag is higher than its window: up and down scrolls it, only to the side a finger lifts a thing (M6.7). */
  readonly scrolls: boolean;
  /** Adds places up to the size the server reports. */
  resize(bagSlots: number): void;
  renderHeader(model: InventoryModel): void;
  renderActions(selection: BagSelection | null, state: { busy: boolean; dead: boolean }): void;
  /** Share of the shared use cooldown still left (0 = ready). */
  setCooldown(fraction: number): void;
  destroy(): void;
}

const ACTIONS: readonly (ItemAction | 'to_bar')[] = [
  'equip',
  'unequip',
  'use',
  'to_bar',
  'destroy',
];

export function createBagView(options: BagViewOptions): BagView {
  const { t, catalog } = options;
  const slots: SlotView[] = [];
  const used = el('span', { className: 'cw-bag__used' });
  const money = el('span', {
    className: 'cw-bag__money',
    attrs: { title: t('ui.inventory.currency_label') },
  });
  const moneyText = el('span');
  money.append(itemArt(catalog?.currency.id ?? 'currency.gold', 'junk', 'cw-bag__coin'), moneyText);
  const grid = el('div', {
    className: 'character-window__grid',
    attrs: { role: 'group', 'aria-label': t('ui.inventory.bag') },
  });
  const name = el('span', { className: 'cw-bag__selected' });
  const busyText = el('span', {
    className: 'cw-bag__busy',
    text: t('ui.inventory.busy'),
    attrs: { role: 'status' },
  });
  busyText.hidden = true;
  const buttons = new Map<ItemAction | 'to_bar', HTMLButtonElement>();
  for (const action of ACTIONS) {
    const node = button(
      t(action === 'to_bar' ? 'ui.hotbar_item.to_bar' : `ui.inventory.action_${action}`),
      () => {
        if (node.getAttribute('aria-disabled') !== 'true') options.act(action);
      },
      action === 'destroy' ? 'button button--small button--danger' : 'button button--small',
    );
    if (action === 'to_bar') node.setAttribute('data-testid', CHARACTER_WINDOW_TEST_IDS.toBar);
    node.hidden = true;
    buttons.set(action, node);
  }
  /** Why „Nasadit“ / „Použít“ is off: on the name line, so the buttons keep their places. */
  const reasonText = el('span', {
    className: 'cw-bag__reason',
    attrs: { id: 'character-window-reason' },
  });
  reasonText.hidden = true;
  const line = el('div', { className: 'cw-bag__line' }, name, reasonText, busyText);
  const buttonRow = el('div', { className: 'cw-bag__buttons' }, ...buttons.values());
  buttons.get('destroy')?.classList.add('cw-bag__destroy');
  const hint = el('p', { className: 'cw-bag__hint', text: t('ui.character_window.hint') });
  const deadText = el('p', {
    className: 'cw-bag__hint cw-bag__hint--dead',
    text: t('ui.character_window.dead'),
    attrs: { role: 'status' },
  });
  deadText.hidden = true;
  const element = el(
    'section',
    {
      className: 'character-window__bag',
      attrs: {
        'aria-label': t('ui.inventory.bag'),
        'data-testid': CHARACTER_WINDOW_TEST_IDS.bag,
        tabindex: '-1',
      },
    },
    el(
      'div',
      { className: 'cw-bag__head' },
      el('h3', { className: 'character-window__heading', text: t('ui.inventory.bag') }),
      used,
      money,
    ),
    grid,
    el('div', { className: 'cw-bag__actions' }, line, buttonRow, hint, deadText),
  );

  // The rule of the chests (ui/chest/chest-grid.ts); a mouse has a wheel.
  let sized: ResizeObserver | null = null;
  const measure = () => grid.classList.toggle('is-long', grid.scrollHeight > grid.clientHeight + 2);
  const noTouch = whenTouch(() => {
    sized = new ResizeObserver(measure);
    sized.observe(grid);
  });

  return {
    element,
    slots,
    get scrolls() {
      return grid.classList.contains('is-long');
    },
    resize(bagSlots) {
      for (let index = slots.length; index < bagSlots; index += 1) {
        const view = createSlotView(bagSlotKey(index), null, options.hooks, options.drag);
        slots.push(view);
        grid.append(view.element);
      }
      // More places do not change the box of the grid, so the observer would not tell.
      if (sized) measure();
    },
    renderHeader(model) {
      used.hidden = !model.loaded;
      used.textContent = t('ui.inventory.slots_used', {
        used: model.usedBagSlots,
        total: model.bagSlots,
      });
      used.classList.toggle(
        'cw-bag__used--full',
        model.loaded && model.usedBagSlots >= model.bagSlots,
      );
      money.hidden = !model.loaded;
      moneyText.textContent = currencyAmountText(catalog, model.currency, t);
    },
    renderActions(selection, { busy, dead }) {
      busyText.hidden = !busy;
      deadText.hidden = !dead;
      buttonRow.hidden = dead || !selection;
      line.hidden = dead || (!selection && !busy);
      hint.hidden = dead || selection !== null || busy;
      const reason = selection?.equipped === false ? selection.reason : null;
      reasonText.hidden = reason === null || busy;
      reasonText.textContent = reason ? t(reason.i18nKey, reason.params) : '';
      reasonText.title = reasonText.textContent;
      name.textContent = selection ? t(selection.item.nameKey) : '';
      name.title = name.textContent;
      if (selection) {
        name.style.setProperty('--rarity-color', rarityColor(catalog, selection.item.rarity));
      }
      const offered: ReadonlySet<string> = new Set(
        selection ? actionsOf(selection.item, selection.equipped) : [],
      );
      for (const [action, node] of buttons) {
        node.hidden =
          action === 'to_bar' ? !selection || selection.barEntry === null : !offered.has(action);
        // `aria-disabled` keeps the keyboard focus on the button while the server answers.
        const refused = reason !== null && (action === 'equip' || action === 'use');
        const off = dead || refused || (busy && action !== 'to_bar');
        if (refused) node.setAttribute('aria-describedby', reasonText.id);
        else node.removeAttribute('aria-describedby');
        if (off) node.setAttribute('aria-disabled', 'true');
        else node.removeAttribute('aria-disabled');
      }
    },
    setCooldown(fraction) {
      grid.classList.toggle('character-window__grid--cooldown', fraction > 0);
      grid.style.setProperty('--sweep', fraction.toFixed(3));
    },
    destroy() {
      noTouch();
      sized?.disconnect();
    },
  };
}
