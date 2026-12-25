/**
 * M6.5 (docs/modules/client-chest.md): the places of a chest or of the bag in the window of the chests, in the look of the bag of the
 * trade window (`shop.css`). The cells are made once and only updated, so focus, scroll, a double click and a drag survive every
 * change. Every place can be dragged from and dropped on (`ui/drag`).
 */
import type { ItemCatalog, ItemCatalogEntry } from '@ronnage/content-schema';
import type { Translate } from '../../i18n/translator';
import type { InventoryEntry } from '../../inventory/inventory-model';
import { catalogItem } from '../../inventory/item-catalog';
import { rarityColor } from '../../inventory/loot-model';
import type { NeededItems } from '../../npc/contracts';
import { itemArt } from '../art-icon';
import type { DragLayer, DragPayload } from '../drag';
import {
  bindShort,
  emptySlot,
  h,
  itemSlot,
  questMark,
  scrollFade,
  setKids,
  setOff,
  setRarity,
} from '../ledger';

export interface ThingGridOptions {
  t: Translate;
  catalog: ItemCatalog;
  label: string;
  /** Marks what a running quest wants; null = no marks here. */
  needed: NeededItems | null;
  drag: DragLayer;
  slotOf: (index: number) => string;
  at: (slot: string) => InventoryEntry | undefined;
  payload: (entry: InventoryEntry) => DragPayload;
  started: (entry: InventoryEntry) => void;
  ended: () => void;
  /** Would letting go on this place mean something? Null = anywhere on the grid. */
  accepts: (payload: DragPayload, slot: string | null) => boolean;
  drop: (slot: string | null) => void;
}

export interface GridState {
  /** Places drawn, and how many of them the chest really has. */
  places: number;
  slots: number;
  picked: string | null;
  fresh: ReadonlySet<string>;
  /** Null = nothing is searched. */
  hit: (itemId: string) => boolean | null;
  waits: (instanceId: string) => boolean;
}

export interface ThingGrid {
  readonly element: HTMLElement;
  update(state: GridState): void;
  cell(index: number): HTMLButtonElement | undefined;
  /** Place of the cell under an event or with the focus, -1 = none. */
  indexOf(target: EventTarget | null): number;
  /** Indices of the things. */
  occupied(): number[];
  columns(): number;
  destroy(): void;
}

export function createThingGrid(options: ThingGridOptions): ThingGrid {
  const { t, catalog, drag } = options;
  const element = h('div', 'shop-grid chest-grid', {
    role: 'listbox',
    'aria-label': options.label,
    tabindex: -1,
  });
  const fade = scrollFade(element);
  const target = (node: HTMLElement, slot: string | null) =>
    drag.target(node, {
      accepts: (payload) => options.accepts(payload, slot),
      over: (on) => node.classList.toggle('is-target', on),
      drop: () => options.drop(slot),
    });
  const unbindGrid = target(element, null);
  const cells: { node: HTMLButtonElement; sign: string; unbind: () => void }[] = [];

  function create(index: number): (typeof cells)[number] {
    const slot = options.slotOf(index);
    const node = h('button', 'shop-cell', {
      type: 'button',
      role: 'option',
      tabindex: -1,
      'data-index': index,
    });
    const unbindSource = drag.source(node, {
      get finger() {
        return element.classList.contains('is-long') ? 'aside' : 'move';
      },
      payload() {
        const entry = options.at(slot);
        return entry && !node.classList.contains('is-waiting') ? options.payload(entry) : null;
      },
      picture() {
        const item = itemOf(options.at(slot));
        return itemArt(item?.id ?? '', item?.icon ?? 'junk');
      },
      started() {
        const entry = options.at(slot);
        if (entry) options.started(entry);
      },
      ended: options.ended,
    });
    const unbindTarget = target(node, slot);
    return {
      node,
      sign: 'new',
      unbind() {
        unbindSource();
        unbindTarget();
      },
    };
  }

  const itemOf = (entry: InventoryEntry | undefined): ItemCatalogEntry | undefined =>
    entry && catalogItem(catalog, entry.itemId);

  function resize(places: number): void {
    while (cells.length > places) {
      const cell = cells.pop();
      cell?.unbind();
      cell?.node.remove();
    }
    while (cells.length < places) {
      const cell = create(cells.length);
      cells.push(cell);
      element.append(cell.node);
    }
  }

  function draw(cell: (typeof cells)[number], entry: InventoryEntry | undefined): void {
    const quest = (entry && options.needed?.questFor(entry.itemId)) ?? null;
    const sign = entry ? [entry.instanceId, entry.itemId, entry.qty, quest].join() : '';
    if (cell.sign === sign) return;
    cell.sign = sign;
    const { node } = cell;
    setOff(node, !entry);
    if (!entry) {
      setKids(node, emptySlot());
      node.setAttribute('aria-label', t('ui.inventory.empty_slot'));
      return;
    }
    const item = itemOf(entry);
    setRarity(node, rarityColor(catalog, item?.rarity ?? 'common'));
    setKids(
      node,
      itemSlot(item ?? { id: entry.itemId, icon: 'junk' }, entry.qty),
      quest !== null && h('span', 'shop-cell__need', {}, questMark('side')),
    );
    const words = [
      item ? bindShort(t(item.nameKey)) : entry.itemId,
      entry.qty > 1 && t('ui.shop.pieces', { count: entry.qty }),
      quest !== null && t('ui.shop.why_quest', { quest }),
    ];
    node.setAttribute('aria-label', words.filter(Boolean).join(', '));
    node.title = words[0] as string;
  }

  /** A finger scrolls a grid that is higher than its window and drags to the side; else it drags every way. */
  const measure = (): void => {
    element.classList.toggle('is-long', element.scrollHeight > element.clientHeight + 2);
    fade();
  };
  const resized = new ResizeObserver(measure);
  resized.observe(element);

  return {
    element,
    cell: (index) => cells[index]?.node,
    indexOf(node) {
      const cell = node instanceof Element ? node.closest<HTMLElement>('.shop-cell') : null;
      return cell && element.contains(cell) ? Number(cell.dataset.index) : -1;
    },
    occupied: () => cells.flatMap((_, index) => (options.at(options.slotOf(index)) ? [index] : [])),
    columns: () => getComputedStyle(element).gridTemplateColumns.split(' ').length,
    update({ places, slots, picked, fresh, hit, waits }) {
      resize(places);
      let roving = -1;
      cells.forEach((cell, index) => {
        const { node } = cell;
        const entry = options.at(options.slotOf(index));
        draw(cell, entry);
        const id = entry?.instanceId ?? null;
        const { classList } = node;
        const selected = id !== null && id === picked;
        node.setAttribute('aria-selected', String(selected));
        classList.toggle('is-above', index >= slots);
        classList.toggle('is-fresh', id !== null && fresh.has(id));
        classList.toggle('is-waiting', id !== null && waits(id));
        classList.toggle('is-dim', entry !== undefined && hit(entry.itemId) === false);
        if (!entry) node.removeAttribute('title');
        if (selected || (roving < 0 && id !== null)) roving = index;
      });
      cells.forEach(({ node }, index) => {
        node.tabIndex = index === Math.max(roving, 0) ? 0 : -1;
      });
      measure();
    },
    destroy() {
      resized.disconnect();
      unbindGrid();
      for (const { unbind } of cells) unbind();
    },
  };
}
