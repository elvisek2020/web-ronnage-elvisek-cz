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
import { isTouchMode } from '../../input/touch-mode';
import type { TooltipText } from '../../inventory/tooltip-model';
import { itemArt } from '../art-icon';
import { el } from '../dom';
import type { DragLayer, DragPayload, DragSource } from '../drag';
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
  /** M4.16 (`ui/drag`): what a drag from this place carries, null = nothing to drag now. */
  payload(key: string): DragPayload | null;
  picture(key: string): HTMLElement;
  /** What makes a finger lift the thing (`DragSource.finger`), absent = `move`. */
  finger?(key: string): DragSource['finger'];
  dragStarted(payload: DragPayload): void;
  dragEnded(): void;
  /** Would a drop of the dragged item do something here? */
  canDrop(key: string, payload: DragPayload): boolean;
  drop(key: string, payload: DragPayload): void;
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
  /** V3: the buckle of a place of the body: its step and the words about it; absent or null = none. */
  buckle?: { readonly step: number; readonly words: string } | null;
  /** Why the item cannot be put on or used, null = fine. */
  reason: TooltipText | null;
}

/** Two taps on one place within this time (ms) put the thing on or use it. */
const DOUBLE_TAP_MS = 350;

export function createSlotView(
  key: string,
  equip: EquipSlotName | null,
  hooks: SlotHooks,
  drag: DragLayer,
): SlotView {
  const element = el('button', {
    className: equip ? `inv-slot inv-slot--equip inv-slot--${equip}` : 'inv-slot',
    // Roving tabindex: the grid gives one of its places 0.
    attrs: { type: 'button', 'data-slot': key, tabindex: '-1' },
  });
  let tappedAtMs = Number.NEGATIVE_INFINITY;
  element.addEventListener('click', (event) => {
    // The second tap of a finger is counted here, as in the chest: the browser may not (Safari on a phone).
    const twice = isTouchMode() && event.timeStamp - tappedAtMs < DOUBLE_TAP_MS;
    tappedAtMs = twice ? Number.NEGATIVE_INFINITY : event.timeStamp;
    if (twice) hooks.primary(key);
    else hooks.select(key);
  });
  element.addEventListener('dblclick', () => {
    if (!isTouchMode()) hooks.primary(key);
  });
  element.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    if (event.pointerType === 'touch') return; // A long press of a finger is no right button.
    hooks.primary(key);
  });
  element.addEventListener('pointerenter', () => hooks.point(key));
  element.addEventListener('focus', () => hooks.point(key));
  element.addEventListener('pointerleave', () => hooks.point(null));
  // A click takes the focus away again; the pointer still rests on the place then.
  element.addEventListener('blur', () => {
    if (!element.matches(':hover')) hooks.point(null);
  });
  drag.source(element, {
    get finger() {
      return hooks.finger?.(key) ?? 'move';
    },
    payload: () => hooks.payload(key),
    picture: () => hooks.picture(key),
    started: (payload) => hooks.dragStarted(payload),
    ended: () => hooks.dragEnded(),
  });
  // The places of the body are no targets of their own: the whole figure column is (equipment-view.ts).
  if (!equip) {
    drag.target(element, {
      accepts: (payload) => hooks.canDrop(key, payload),
      over: (on) => element.classList.toggle('inv-slot--target', on),
      drop: (payload) => hooks.drop(key, payload),
    });
  }
  return { key, equip, element };
}

/** Draws the content of a place (idempotent). */
export function writeSlot(view: SlotView, content: SlotContent): void {
  const { t, entry, item, reason, buckle = null } = content;
  const { element, equip } = view;
  const slotName = equip ? t(`ui.inventory.slot.${equip}`) : null;
  const pips = buckle
    ? el(
        'span',
        { className: 'inv-slot__buckle' },
        ...Array.from({ length: buckle.step }, () => el('i', {})),
      )
    : null;
  element.classList.toggle('inv-slot--empty', !entry);
  element.classList.toggle('inv-slot--selected', entry !== undefined && content.selected);
  element.classList.toggle('inv-slot--unusable', entry !== undefined && reason !== null);
  if (!entry) {
    delete element.dataset.rarity;
    element.replaceChildren(
      ...(equip ? [itemIcon(EQUIP_SLOT_ICONS[equip], 'item-icon item-icon--ghost')] : []),
      ...(pips ? [pips] : []),
    );
    element.style.removeProperty('--rarity-color');
    const empty = t('ui.inventory.empty_slot');
    const about = buckle ? `. ${buckle.words}` : '';
    element.setAttribute('aria-label', slotName ? `${slotName}: ${empty}${about}` : empty);
    element.title = buckle ? `${slotName}\n${buckle.words}` : (slotName ?? '');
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
  if (pips) children.push(pips);
  element.replaceChildren(...children);
  const parts = [item ? t(item.nameKey) : entry.itemId];
  if (entry.qty > 1) parts.push(t('ui.inventory.qty', { qty: entry.qty }));
  if (reason) parts.push(t(reason.i18nKey, reason.params));
  if (buckle) parts.push(buckle.words);
  const label = parts.join(', ');
  element.setAttribute('aria-label', slotName ? `${slotName}: ${label}` : label);
}

/** Roving tabindex of one grid: only `current` is reachable with Tab. */
export function setRoving(views: Iterable<SlotView>, current: string): void {
  for (const view of views) view.element.tabIndex = view.key === current ? 0 : -1;
}
