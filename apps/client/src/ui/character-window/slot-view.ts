/**
 * M4.14 (docs/milestones/M4.14.md §6.4): one item place of the character window (bag or equipment):
 * painted icon (M4.15, ui/art-icon.ts) in a frame of the rarity colour, quantity, the lock of an item the character cannot use and the shared
 * use cooldown sweep. Purely drawing plus event forwarding; the rules live in the shell
 * (`character-window.ts`) and the pure models. Text only through `textContent`, colours and the
 * sweep through custom properties (CSP: no inline style attributes in markup).
 */
import type { ItemCatalog, ItemCatalogEntry } from '@ronnage/content-schema';
import type { EquipSlotName } from '@ronnage/protocol';
import type { Translate } from '../../i18n/translator';
import type { InventoryEntry } from '../../inventory/inventory-model';
import { rarityColor } from '../../inventory/loot-model';
import type { TooltipText } from '../../inventory/tooltip-model';
import { itemArt } from '../art-icon';
import { el } from '../dom';
import { icon } from '../icons';
import { EQUIP_SLOT_ICONS, itemIcon } from '../inventory/item-icons';
import '../inventory/inventory.css';

/** What a place reports; the shell decides. */
export interface SlotHooks {
  select(key: string): void;
  /** Double click or right click: equip / unequip / use. */
  primary(key: string): void;
  /** Pointer or keyboard focus entered (key) or left (null) the place. */
  point(key: string | null): void;
  /** False = nothing to drag (the drag is cancelled). */
  dragStart(key: string, event: DragEvent): boolean;
  dragEnd(): void;
  /** Would a drop of the dragged item do something here? */
  canDrop(key: string): boolean;
  drop(key: string): void;
}

export interface SlotView {
  readonly key: string;
  readonly equip: EquipSlotName | null;
  readonly element: HTMLButtonElement;
}

export interface SlotContent {
  t: Translate;
  catalog: ItemCatalog | null;
  entry: InventoryEntry | undefined;
  item: ItemCatalogEntry | undefined;
  selected: boolean;
  /** Why the item cannot be put on or used, null = fine. */
  reason: TooltipText | null;
  draggable: boolean;
}

export function createSlotView(
  key: string,
  equip: EquipSlotName | null,
  hooks: SlotHooks,
): SlotView {
  const element = el('button', {
    className: equip ? `inv-slot inv-slot--equip inv-slot--${equip}` : 'inv-slot',
    // Roving tabindex: the grid gives one of its places 0.
    attrs: { type: 'button', 'data-slot': key, tabindex: '-1' },
  });
  element.addEventListener('click', () => hooks.select(key));
  element.addEventListener('dblclick', () => hooks.primary(key));
  element.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    hooks.primary(key);
  });
  element.addEventListener('pointerenter', () => hooks.point(key));
  element.addEventListener('focus', () => hooks.point(key));
  element.addEventListener('pointerleave', () => hooks.point(null));
  // A click takes the focus away again; the pointer still rests on the place then.
  element.addEventListener('blur', () => {
    if (!element.matches(':hover')) hooks.point(null);
  });
  element.addEventListener('dragstart', (event) => {
    if (!hooks.dragStart(key, event)) event.preventDefault();
    else element.classList.add('inv-slot--dragging');
  });
  element.addEventListener('dragend', () => {
    element.classList.remove('inv-slot--dragging');
    hooks.dragEnd();
  });
  element.addEventListener('dragover', (event) => {
    if (!hooks.canDrop(key)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    element.classList.add('inv-slot--target');
  });
  element.addEventListener('dragleave', () => {
    // The equipment place of the dragged item stays lit during the whole drag (equipment-view.ts).
    if (!equip) element.classList.remove('inv-slot--target');
  });
  element.addEventListener('drop', (event) => {
    if (!hooks.canDrop(key)) return;
    event.preventDefault();
    element.classList.remove('inv-slot--target');
    hooks.drop(key);
  });
  return { key, equip, element };
}

/** Draws the content of a place (idempotent). */
export function writeSlot(view: SlotView, content: SlotContent): void {
  const { t, entry, item, reason } = content;
  const { element, equip } = view;
  const slotName = equip ? t(`ui.inventory.slot.${equip}`) : null;
  element.classList.toggle('inv-slot--empty', !entry);
  element.classList.toggle('inv-slot--selected', entry !== undefined && content.selected);
  element.classList.toggle('inv-slot--unusable', entry !== undefined && reason !== null);
  element.draggable = entry !== undefined && content.draggable;
  if (!entry) {
    delete element.dataset.rarity;
    element.replaceChildren(
      ...(equip ? [itemIcon(EQUIP_SLOT_ICONS[equip], 'item-icon item-icon--ghost')] : []),
    );
    element.style.removeProperty('--rarity-color');
    const empty = t('ui.inventory.empty_slot');
    element.setAttribute('aria-label', slotName ? `${slotName}: ${empty}` : empty);
    element.title = slotName ?? '';
    return;
  }
  element.title = '';
  element.dataset.rarity = item?.rarity ?? 'common';
  element.style.setProperty(
    '--rarity-color',
    rarityColor(content.catalog, item?.rarity ?? 'common'),
  );
  const children: Node[] = [itemArt(entry.itemId, item?.icon ?? 'junk')];
  if (!equip && item?.use) children.push(el('span', { className: 'inv-slot__sweep' }));
  if (entry.qty > 1) {
    children.push(el('span', { className: 'inv-slot__qty', text: String(entry.qty) }));
  }
  if (reason) children.push(icon('lock', 'icon inv-slot__lock'));
  element.replaceChildren(...children);
  const parts = [item ? t(item.nameKey) : entry.itemId];
  if (entry.qty > 1) parts.push(t('ui.inventory.qty', { qty: entry.qty }));
  if (reason) parts.push(t(reason.i18nKey, reason.params));
  const label = parts.join(', ');
  element.setAttribute('aria-label', slotName ? `${slotName}: ${label}` : label);
}

/** Roving tabindex of one grid: only `current` is reachable with Tab. */
export function setRoving(views: Iterable<SlotView>, current: string): void {
  for (const view of views) view.element.tabIndex = view.key === current ? 0 : -1;
}
