/**
 * M5 (docs/milestones/M5.md §9, §10.2): the inventory panel (`I`), shown as an overlay: paper doll
 * on the left (7 slots), the bag on the right (8 × 5 places for 40 slots), money and the selected
 * item's actions below. Everything is drawn from the `InventoryModel` (the server's view) –
 * nothing changes before the server's answer arrives.
 *
 * Interaction:
 * - hover / focus of an occupied place: tooltip with stats, ▲/▼ comparison and requirements;
 * - right click (or double click): equip / unequip / use (`primaryAction`);
 * - click (Enter, Space): selects the place; the action row offers equip/unequip/use and „Zničit“
 *   (confirmation dialog), Delete opens the dialog too;
 * - drag & drop by the rules of `panel-rules.ts`;
 * - while a request waits (busy) every action is disabled and the cursor shows progress.
 * - M4.10 (ADR 0036): a usable item (draught, tonic) in the bag can be dragged onto the action bar
 *   (`bar-drag-bridge.ts` opens the overlay for the drag) or put there with „Na lištu“ in the
 *   action row (first empty slot).
 * Text only through `textContent`; colours through CSS custom properties.
 */
import './inventory.css';
import type { ItemCatalog, ItemCatalogEntry } from '@ronnage/content-schema';
import { EQUIP_SLOTS, type EquipSlotName } from '@ronnage/protocol';
import type { Translate } from '../../i18n/translator';
import type { InventoryHotbarHooks } from '../../inventory/inventory-controller';
import { catalogItem, currencyAmountText } from '../../inventory/item-catalog';
import {
  BUSY_TIMEOUT_MS,
  bagIndexOf,
  bagSlotKey,
  equipNameOf,
  equipSlotKey,
  type InventoryEntry,
  type InventoryModel,
} from '../../inventory/inventory-model';
import { rarityColor } from '../../inventory/loot-model';
import { dropIntent } from '../../inventory/panel-rules';
import {
  primaryAction,
  tooltipOf,
  type ItemAction,
  type TooltipView,
} from '../../inventory/tooltip-model';
import { button, el } from '../dom';
import { encodeDragPayload, HOTBAR_DRAG_TYPE } from '../hotbar-drag';
import { actionBarElement, openBarForDrag } from './bar-drag-bridge';
import { EQUIP_SLOT_ICONS, itemIcon } from './item-icons';
import { createTooltipHost } from './item-tooltip';

/** Bag places per row (`.inventory__grid` in inventory.css). */
export const BAG_COLUMNS = 8;

export interface InventoryPanelActions {
  equip(instanceId: string): void;
  unequip(slot: EquipSlotName, toSlot?: string): void;
  move(from: string, to: string): void;
  use(instanceId: string): void;
  /** Opens the destroy confirmation for the item in a place. */
  destroy(entry: InventoryEntry): void;
}

export interface InventoryPanelOptions {
  t: Translate;
  catalog: ItemCatalog | null;
  model: InventoryModel;
  actions: InventoryPanelActions;
  /** True while a request waits for its answer (`InventoryNet.busy`). */
  busy: () => boolean;
  /** Own class and level (requirements in the tooltip). */
  viewer: () => { classId: string | null; level: number | null };
  close: () => void;
  /**
   * M4.10: action bar hooks. `entryOf(itemId)` = the bar entry of a usable item (null otherwise);
   * `add(entry)` puts it on the first empty slot (the app shows `bar_full` when there is none).
   * Absent = no „Na lištu“ and no drag onto the bar.
   */
  hotbar?: InventoryHotbarHooks;
}

export interface InventoryPanel {
  readonly element: HTMLElement;
  /** Redraws from the model (also called on every model change). */
  refresh(): void;
  destroy(): void;
}

interface SlotView {
  key: string;
  element: HTMLButtonElement;
  equip: EquipSlotName | null;
}

export function createInventoryPanel(options: InventoryPanelOptions): InventoryPanel {
  const { t, catalog, model, actions } = options;
  let selected: string | null = null;
  let dragFrom: InventoryEntry | null = null;
  let busyTimer: ReturnType<typeof setTimeout> | null = null;
  /** M4.10: restores the overlay after a drag towards the action bar. */
  let closeBarPath: (() => void) | null = null;
  const slots = new Map<string, SlotView>();

  const closeButton = button(t('ui.inventory.close'), options.close, 'button button--small');
  closeButton.setAttribute('data-autofocus', '');
  const header = el(
    'header',
    { className: 'inventory__header' },
    el('h2', { className: 'shell-panel__title inventory__title', text: t('ui.inventory.title') }),
    closeButton,
  );

  const doll = el('div', { className: 'inventory__doll' });
  for (const slot of EQUIP_SLOTS) {
    const view = createSlot(equipSlotKey(slot), slot);
    view.element.classList.add('inv-slot--equip', `inv-slot--${slot}`);
    doll.append(view.element);
  }
  const bagGrid = el('div', { className: 'inventory__grid' });
  const slotsUsed = el('span', { className: 'inventory__used' });
  const dollColumn = el(
    'div',
    { className: 'inventory__column inventory__column--doll' },
    el('h3', { className: 'shell-panel__heading', text: t('ui.inventory.equipment') }),
    doll,
  );
  const bagColumn = el(
    'div',
    { className: 'inventory__column inventory__column--bag' },
    el(
      'div',
      { className: 'inventory__bag-head' },
      el('h3', { className: 'shell-panel__heading', text: t('ui.inventory.bag') }),
      slotsUsed,
    ),
    bagGrid,
  );
  const body = el('div', { className: 'inventory__body' }, dollColumn, bagColumn);

  const money = el('span', { className: 'inventory__money-value' });
  const busyText = el('span', { className: 'inventory__busy', text: t('ui.inventory.busy') });
  busyText.hidden = true;
  const actionName = el('span', { className: 'inventory__selected-name' });
  const actionButtons = el('div', { className: 'inventory__action-buttons' });
  const actionRow = el('div', { className: 'inventory__actions' }, actionName, actionButtons);
  const footer = el(
    'footer',
    { className: 'inventory__footer' },
    el(
      'p',
      { className: 'inventory__money' },
      el('span', { className: 'inventory__money-label', text: t('ui.inventory.currency_label') }),
      money,
    ),
    busyText,
    actionRow,
    el('p', { className: 'shell-panel__muted inventory__hint', text: t('ui.inventory.hint') }),
    el('p', { className: 'shell-panel__muted inventory__hint', text: t('ui.loot.alt_hint') }),
  );

  const element = el(
    'section',
    { className: 'shell-panel inventory', attrs: { 'data-ui-sound': 'off' } },
    header,
    body,
    footer,
  );
  const tooltip = createTooltipHost(element, t);

  function createSlot(key: string, equip: EquipSlotName | null): SlotView {
    const slotElement = el('button', {
      className: 'inv-slot',
      attrs: { type: 'button', 'data-slot': key },
    });
    const view: SlotView = { key, element: slotElement, equip };
    slots.set(key, view);
    slotElement.addEventListener('click', () => select(key));
    slotElement.addEventListener('dblclick', () => runPrimary(key));
    slotElement.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      runPrimary(key);
    });
    slotElement.addEventListener('keydown', (event) => {
      if (event.key === 'Delete' && !event.repeat) {
        event.preventDefault();
        requestDestroy(key);
      }
    });
    const show = () => showTooltip(key);
    slotElement.addEventListener('pointerenter', show);
    slotElement.addEventListener('focus', show);
    const hide = () => {
      if (tooltip.shownFor === slotElement) tooltip.hide();
    };
    slotElement.addEventListener('pointerleave', hide);
    slotElement.addEventListener('blur', hide);
    // Drag & drop (§10.2).
    slotElement.addEventListener('dragstart', (event) => {
      const entry = model.at(key);
      if (!entry || options.busy()) {
        event.preventDefault();
        return;
      }
      dragFrom = entry;
      tooltip.hide();
      event.dataTransfer?.setData('text/plain', key);
      if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
      // M4.10: a usable item in the bag may also be dropped onto the action bar.
      const barEntry =
        bagIndexOf(key) === null ? null : (options.hotbar?.entryOf(entry.itemId) ?? null);
      if (barEntry && event.dataTransfer) {
        event.dataTransfer.setData(
          HOTBAR_DRAG_TYPE,
          encodeDragPayload({ kind: 'entry', entry: barEntry }),
        );
        event.dataTransfer.effectAllowed = 'copyMove';
        closeBarPath?.();
        closeBarPath = openBarForDrag(actionBarElement());
      }
      slotElement.classList.add('inv-slot--dragging');
    });
    slotElement.addEventListener('dragend', () => {
      closeBarPath?.();
      closeBarPath = null;
      dragFrom = null;
      slotElement.classList.remove('inv-slot--dragging');
      for (const other of slots.values()) other.element.classList.remove('inv-slot--target');
    });
    slotElement.addEventListener('dragover', (event) => {
      if (!dragFrom || !intentFor(key)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      slotElement.classList.add('inv-slot--target');
    });
    slotElement.addEventListener('dragleave', () =>
      slotElement.classList.remove('inv-slot--target'),
    );
    slotElement.addEventListener('drop', (event) => {
      slotElement.classList.remove('inv-slot--target');
      const intent = intentFor(key);
      dragFrom = null;
      if (!intent) return;
      event.preventDefault();
      if (options.busy()) return;
      if (intent.kind === 'move') actions.move(intent.from, intent.to);
      else if (intent.kind === 'equip') actions.equip(intent.instanceId);
      else actions.unequip(intent.slot, intent.toSlot);
      selected = key;
    });
    return view;
  }

  function intentFor(key: string) {
    if (!dragFrom) return null;
    return dropIntent(dragFrom, key, itemOf(dragFrom));
  }

  function itemOf(entry: InventoryEntry | undefined): ItemCatalogEntry | undefined {
    return entry && catalog ? catalogItem(catalog, entry.itemId) : undefined;
  }

  function tooltipFor(entry: InventoryEntry): TooltipView | null {
    const item = itemOf(entry);
    if (!item) return null;
    const equipped = equipNameOf(entry.slot) !== null;
    const current =
      !equipped && item.slot !== null ? (itemOf(model.equipped(item.slot)) ?? null) : null;
    const viewer = options.viewer();
    return tooltipOf(
      { item, qty: entry.qty, equipped, current },
      {
        catalog,
        classId: viewer.classId,
        level: viewer.level,
        className: (classId) => t(`${classId}.name`),
      },
    );
  }

  function showTooltip(key: string): void {
    const entry = model.at(key);
    const view = entry ? tooltipFor(entry) : null;
    const slot = slots.get(key);
    if (!view || !slot) {
      tooltip.hide();
      return;
    }
    tooltip.show(view, slot.element);
  }

  function select(key: string): void {
    selected = model.at(key) ? key : null;
    refresh();
  }

  function runPrimary(key: string): void {
    const entry = model.at(key);
    const item = itemOf(entry);
    if (!entry || !item || options.busy()) return;
    const action = primaryAction(item, equipNameOf(entry.slot) !== null);
    if (action) perform(action, entry);
  }

  function requestDestroy(key: string): void {
    const entry = model.at(key);
    if (entry && !options.busy()) actions.destroy(entry);
  }

  function perform(action: ItemAction, entry: InventoryEntry): void {
    if (options.busy()) return;
    selected = entry.slot;
    switch (action) {
      case 'equip':
        actions.equip(entry.instanceId);
        break;
      case 'unequip': {
        const slot = equipNameOf(entry.slot);
        if (slot && (EQUIP_SLOTS as readonly string[]).includes(slot)) {
          actions.unequip(slot as EquipSlotName);
        }
        break;
      }
      case 'use':
        actions.use(entry.instanceId);
        break;
      case 'destroy':
        actions.destroy(entry);
        break;
    }
  }

  function writeSlot(view: SlotView, busy: boolean): void {
    const entry = model.at(view.key);
    const item = itemOf(entry);
    const slotElement = view.element;
    slotElement.classList.toggle('inv-slot--empty', !entry);
    slotElement.classList.toggle(
      'inv-slot--selected',
      entry !== undefined && selected === view.key,
    );
    slotElement.draggable = entry !== undefined && !busy;
    if (!entry) {
      const children: Node[] = [];
      if (view.equip)
        children.push(itemIcon(EQUIP_SLOT_ICONS[view.equip], 'item-icon item-icon--ghost'));
      slotElement.replaceChildren(...children);
      slotElement.style.removeProperty('--rarity-color');
      const label = view.equip
        ? `${t(`ui.inventory.slot.${view.equip}`)}: ${t('ui.inventory.empty_slot')}`
        : t('ui.inventory.empty_slot');
      slotElement.setAttribute('aria-label', label);
      slotElement.title = view.equip ? t(`ui.inventory.slot.${view.equip}`) : '';
      return;
    }
    const color = rarityColor(catalog, item?.rarity ?? 'common');
    slotElement.style.setProperty('--rarity-color', color);
    const icon = itemIcon(item?.icon ?? 'junk');
    const children: Node[] = [icon];
    if (entry.qty > 1) {
      children.push(el('span', { className: 'inv-slot__qty', text: String(entry.qty) }));
    }
    slotElement.replaceChildren(...children);
    const name = item ? t(item.nameKey) : entry.itemId;
    slotElement.setAttribute(
      'aria-label',
      entry.qty > 1 ? `${name}, ${t('ui.inventory.qty', { qty: entry.qty })}` : name,
    );
    slotElement.title = '';
  }

  function writeActions(busy: boolean): void {
    const entry = selected ? model.at(selected) : undefined;
    const item = itemOf(entry);
    if (!entry || !item) {
      selected = null;
      actionRow.hidden = true;
      actionButtons.replaceChildren();
      return;
    }
    actionRow.hidden = false;
    actionName.textContent = t(item.nameKey);
    actionName.style.setProperty('--rarity-color', rarityColor(catalog, item.rarity));
    const view = tooltipFor(entry);
    const buttons = (view?.actions ?? ['destroy']).map((action) => {
      const node = button(
        t(`ui.inventory.action_${action}`),
        () => perform(action, entry),
        action === 'destroy' ? 'button button--small button--danger' : 'button button--small',
      );
      node.disabled = busy;
      return node;
    });
    // M4.10: „Na lištu“ for a usable item in the bag.
    const barEntry =
      bagIndexOf(entry.slot) === null ? null : (options.hotbar?.entryOf(entry.itemId) ?? null);
    if (barEntry && options.hotbar) {
      const hooks = options.hotbar;
      const toBar = button(
        t('ui.hotbar_item.to_bar'),
        () => hooks.add(barEntry),
        'button button--small',
      );
      toBar.setAttribute('data-testid', 'inventory-to-bar');
      buttons.splice(Math.max(buttons.length - 1, 0), 0, toBar);
    }
    actionButtons.replaceChildren(...buttons);
  }

  function refresh(): void {
    const busy = options.busy();
    // The bag grows to the size the server reports (40 by default).
    const bagSlots = Math.max(model.bagSlots, catalog?.bagSlots ?? 0);
    for (let index = 0; index < bagSlots; index += 1) {
      const key = bagSlotKey(index);
      if (!slots.has(key)) bagGrid.append(createSlot(key, null).element);
    }
    for (const view of slots.values()) writeSlot(view, busy);
    slotsUsed.textContent = t('ui.inventory.slots_used', {
      used: model.usedBagSlots,
      total: model.bagSlots,
    });
    money.textContent = currencyAmountText(catalog, model.currency, t);
    busyText.hidden = !busy;
    element.classList.toggle('inventory--busy', busy);
    writeActions(busy);
    const shown = tooltip.shownFor?.dataset.slot;
    if (shown) showTooltip(shown);
    if (busyTimer) clearTimeout(busyTimer);
    busyTimer = busy ? setTimeout(refresh, BUSY_TIMEOUT_MS + 50) : null;
  }

  const unsubscribe = model.subscribe(refresh);
  refresh();

  return {
    element,
    refresh,
    destroy() {
      unsubscribe();
      closeBarPath?.();
      closeBarPath = null;
      if (busyTimer) clearTimeout(busyTimer);
      busyTimer = null;
      tooltip.hide();
    },
  };
}
