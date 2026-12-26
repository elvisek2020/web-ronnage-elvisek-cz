/**
 * M6 (docs/milestones/M6-UI.md §9, docs/modules/client-npc.md): the trade window: goods | deed | bag
 * under the head with the merchant. It connects the columns with the state (`shop/shop-desk.ts`) and
 * carries mouse, keyboard and focus; it decides nothing about a trade.
 *
 * Mouse: click picks, double click trades (one ware, the whole stack), the right button sells a bag
 * stack and only picks a ware. One delegated listener per list with `event.detail`, never `dblclick`.
 * M4.18: the tick in the corner of a thing, Ctrl or Cmd + click and `Shift + Enter` take it into the sale list; while
 * the list is open every click, right click, `Enter` and Space on a thing takes it in or out, and the arrows only move.
 * Safari does not focus a clicked button, so every press sets the focus itself.
 */
// The shared parts first: this sheet builds on them.
import '../ledger/ledger.css';
import './shop.css';
import type { ItemCatalog, NpcGuideEntry } from '@ronnage/content-schema';
import type { BuybackEntry, ShopOpenMessage } from '@ronnage/protocol';
import type { Translate } from '../../i18n/translator';
import { keyText } from '../../input/keymap';
import { wornGearOf } from '../../inventory/gear-sets';
import { bagSlotKey, type InventoryModel } from '../../inventory/inventory-model';
import type { NeededItems } from '../../npc/contracts';
import { nextCell, type GridKey } from '../../shop/bag-grid';
import { ShopDesk, type ShopLayer, type ShopTab, type Stamp } from '../../shop/shop-desk';
import type { Buyer } from '../../shop/shop-model';
import type { ShopOutcome, ShopRequest } from '../../shop/shop-net';
import {
  bindShort,
  closeButton,
  coin,
  focusOn,
  frame,
  h,
  keyCap,
  niche,
  num,
  pennant,
  pressesButton,
  setText,
  setVars,
  stepFocus,
  tabStrip,
  type KeyUse,
} from '../ledger';
import { createBagColumn } from './bag-column';
import { createDeed } from './deed';
import { createGoodsColumn } from './goods-column';

/** Room width from which the sale prices stand under every cell (the class `large`). */
const LARGE_ROOM_PX = 1500;
/** Firefox on a Mac sends a click after the context menu of Ctrl + click: within this time (ms) it is the same press. */
const SAME_PRESS_MS = 400;
/** The pointer of the leaf stays this far from its ends (px). */
const POINTER_MARGIN = 26;

export interface ShopWindowOptions {
  t: Translate;
  person: Pick<NpcGuideEntry, 'id' | 'nameKey' | 'role' | 'roleKey'>;
  /** The merchant's line while nothing is picked. */
  greeting: string;
  catalog: ItemCatalog;
  model: InventoryModel;
  needed: NeededItems;
  buyer: () => Buyer;
  start: (request: ShopRequest) => boolean;
  busy: () => boolean;
  maxBuyQty: number;
  confirmPriceShare: number;
  /** A trade was committed (sound, gesture). */
  committed: (stamp: Stamp) => void;
  close: () => void;
}

export interface ShopWindow {
  readonly element: HTMLElement;
  /** `shop_open`; `first` = the window opens with it (it must be in the document already). */
  open(shop: ShopOpenMessage, first: boolean, takeFocus: boolean): void;
  setBuyback(entries: readonly BuybackEntry[]): void;
  settled(outcome: ShopOutcome): void;
  /** Own level changed. */
  refresh(): void;
  readonly layer: ShopLayer;
  /** `Esc` inside the window: question, then sale list; false = the window itself. */
  escape(): boolean;
  /** Key `I`: the focus goes into the bag. */
  focusBag(): void;
  key(event: KeyboardEvent): KeyUse;
  destroy(): void;
}

export function createShopWindow(options: ShopWindowOptions): ShopWindow {
  const { t, catalog, model, person } = options;
  const name = bindShort(t(person.nameKey));
  const role = t(person.roleKey);
  const root = frame('shop-window', `${role} – ${name}`);
  root.dataset.testid = 'shop-window';

  const desk = new ShopDesk({
    catalog,
    model,
    start: options.start,
    busy: options.busy,
    buyer: options.buyer,
    needed: options.needed,
    className: (classId) => t(`${classId}.name`),
    maxBuyQty: options.maxBuyQty,
    confirmPriceShare: options.confirmPriceShare,
    changed: (list) => draw(list),
    committed: (stamp) => {
      deed.stamp(stamp);
      options.committed(stamp);
    },
  });

  // --- parts --------------------------------------------------------------------------------------------

  const quip = h('p', 'shop-quip', { 'aria-live': 'polite' });
  const purse = h('span');
  const purseBox = h(
    'div',
    'shop-purse',
    { title: t('ui.shop.purse') },
    h('span', 'shop-purse__label', {}, t('ui.shop.purse')),
    h('span', 'rl-money', {}, purse, coin()),
  );
  const strip = tabStrip<ShopTab>(
    role,
    [
      { id: 'wares', text: t('ui.shop.tab_buy') },
      { id: 'back', text: t('ui.shop.tab_buyback') },
      { id: 'bag', text: t('ui.shop.tab_bag'), className: 'shop-tab--bag' },
    ],
    (tab) => {
      desk.setTab(tab);
      goods.list.scrollTop = 0;
    },
  );
  const goods = createGoodsColumn({
    t,
    label: role,
    catalog,
    desk,
    buyer: options.buyer,
    className: (classId) => t(`${classId}.name`),
  });
  const deed = createDeed({
    gear: () => wornGearOf(model),
    t,
    catalog,
    desk,
    buyer: options.buyer,
    enterKey: keyText('Enter', t),
    modifier: navigator.userAgent.includes('Macintosh') ? 'Cmd' : 'Ctrl',
    act: () => act(),
    actSecond: () => actSecond(),
    cancel: () => escape(),
  });
  const bag = createBagColumn({
    t,
    catalog,
    model,
    needed: options.needed,
    openSale: () => {
      desk.openSale();
      const { page } = desk;
      // Nothing picked ahead: the quick picks are the first thing to use, not a gold button that is off.
      const picks = page.kind === 'sale' && page.lines.length === 0;
      focusOn(picks ? deed.element.querySelector<HTMLElement>('.sale-pick') : deed.primary);
    },
  });
  /** `sale` = shown only with (true) or only without (false) the open sale list; there keys and clicks mean other things. */
  const hint = (keys: string | null, words: string, sale: 'true' | 'false' | null = null) =>
    h('span', '', { 'data-sale': sale }, keys !== null && keyCap(keys), t(words));
  root.append(
    niche(person, 'rl-niche--shop'),
    h(
      'header',
      `shop-head cloth--${person.role}`,
      {},
      h('div', 'shop-head__who', {}, h('h2', 'rl-title', {}, name), pennant(person, t)),
      quip,
      purseBox,
      closeButton(t('ui.shop.close'), options.close),
    ),
    strip.element,
    goods.element,
    deed.element,
    bag.element,
    h(
      'footer',
      'shop-keys',
      { 'aria-hidden': true },
      hint('↑ ↓', 'ui.shop.hint_move'),
      hint('← →', 'ui.shop.hint_side'),
      hint(keyText('Enter', t), 'ui.shop.hint_trade', 'false'),
      hint(keyText('Enter', t), 'ui.sale.key_enter', 'true'),
      hint('Alt', 'ui.shop.hint_prices'),
      hint(keyText('Escape', t), 'ui.shop.hint_back', 'false'),
      hint(keyText('Escape', t), 'ui.sale.key_back', 'true'),
      h('span', 'shop-keys__free', { 'data-sale': 'false' }, t('ui.shop.hint_dbl')),
      h('span', 'shop-keys__free', { 'data-sale': 'true' }, t('ui.sale.key_click')),
      hint(null, 'ui.shop.sell_hint', 'false'),
    ),
  );

  // --- drawing -------------------------------------------------------------------------------------------

  let shownPurse: number | null = null;
  let opened = false;

  function drawPurse(): void {
    if (desk.purse === shownPurse) return;
    setText(purse, num(desk.purse));
    if (shownPurse !== null) {
      // Restarts the swell of the number.
      purseBox.classList.remove('is-changed');
      void purseBox.offsetWidth;
      purseBox.classList.add('is-changed');
    }
    shownPurse = desk.purse;
  }

  /** The merchant's own words where the content has some (`<key>_own.<person>`), else the common line. */
  function said(line: NonNullable<ShopDesk['quip']>): string {
    const own = `${line.key}_own.${person.id.replace(/^npc\./, '')}`;
    const words = t(own, line.params);
    return words === own ? t(line.key, line.params) : words;
  }

  function draw(list: boolean): void {
    if (!opened) return;
    root.dataset.tab = desk.tab;
    root.dataset.sale = String(desk.isListing);
    root.setAttribute('aria-busy', String(desk.busy));
    const line = desk.quip;
    const words = line ? bindShort(said(line)) : options.greeting;
    // A refusal is the game speaking, not the merchant.
    setText(quip, line !== null && line === desk.note ? words : `„${words}“`);
    quip.title = quip.textContent;
    drawPurse();
    strip.select(desk.tab);
    strip.count('back', desk.buybackEntries.length > 0 ? num(desk.buybackEntries.length) : null);
    strip.count('bag', `${model.usedBagSlots}/${model.bagSlots}`);

    const focused = document.activeElement;
    const lostPlace = focused instanceof HTMLElement ? placeOf(focused) : null;
    if (list) goods.rebuild();
    else goods.update();
    deed.update();
    const { page } = desk;
    bag.update({
      picked: desk.bagPick,
      fresh: desk.fresh,
      target:
        page.kind === 'deed' && desk.compare(page.subject.item) ? page.subject.item.slot : null,
      sale: desk.saleOffer,
      marks: desk.isListing ? desk.saleMarks : null,
    });
    aim();
    const gone = focused instanceof HTMLElement && focused.offsetParent === null;
    const lost = gone && !root.contains(document.activeElement);
    if (lostPlace && lost) restoreFocus(lostPlace);
  }

  /** Where a focused control stands, to find a stand-in when it is drawn away. */
  const placeOf = (node: HTMLElement): 'goods' | 'deed' | null =>
    goods.element.contains(node) ? 'goods' : deed.element.contains(node) ? 'deed' : null;

  function restoreFocus(place: 'goods' | 'deed'): void {
    if (place === 'goods') {
      const row = desk.rowPick ?? desk.rowIds[0];
      focusOn(row === undefined ? goods.list : (goods.row(row) ?? goods.list));
    } else
      focusOn(
        deed.primary ?? deed.element.querySelector<HTMLElement>('button:not([hidden])') ?? root,
      );
  }

  /** The bronze pointer on the leaf's edge shows where the thing on it lies. */
  function aim(): void {
    const { paper } = deed;
    if (!paper || paper.offsetHeight === 0) return;
    const fromBag = desk.bagPick !== null;
    const from = root.querySelector<HTMLElement>(
      fromBag ? '.shop-cell[aria-selected="true"]' : '.shop-row[aria-selected="true"]',
    );
    const area = (fromBag ? bag.grid : goods.list).getBoundingClientRect();
    const box = from?.getBoundingClientRect();
    const middle = box ? box.top + box.height / 2 : 0;
    const seen = box !== undefined && box.height > 0 && middle > area.top && middle < area.bottom;
    paper.classList.toggle('has-no-aim', !seen);
    if (!seen) return;
    const leaf = paper.getBoundingClientRect();
    const zoom = leaf.height / paper.offsetHeight;
    paper.classList.toggle('aims-right', box.left > leaf.left);
    const y = (middle - leaf.top) / zoom;
    const end = paper.offsetHeight - POINTER_MARGIN;
    setVars(paper, { '--aim': `${Math.max(POINTER_MARGIN, Math.min(end, y))}px` });
  }
  goods.list.addEventListener('scroll', aim, { passive: true });
  bag.grid.addEventListener('scroll', aim, { passive: true });
  const resized = new ResizeObserver(() => {
    if (opened) draw(false);
  });

  const unsubscribe = model.subscribe(() => desk.refresh());

  // --- picking and mouse ----------------------------------------------------------------------------------

  const entryAt = (index: number) => model.at(bagSlotKey(index));

  function show(node: HTMLElement | null | undefined, ring: boolean): void {
    focusOn(node, ring);
    node?.scrollIntoView({ block: 'nearest' });
  }

  // While a trade is on its way the pick stays, so the focus must stay with it: `Enter` afterwards
  // belongs to the row that is lit.
  function pickRow(id: string, ring: boolean): void {
    if (desk.busy) return;
    desk.choose({ side: desk.tab === 'back' ? 'back' : 'buy', id });
    show(goods.row(id), ring);
  }

  function pickCell(index: number, ring: boolean): boolean {
    const entry = entryAt(index);
    if (!entry || desk.busy) return false;
    desk.choose({ side: 'sell', id: entry.instanceId });
    show(bag.cells[index], ring);
    return true;
  }

  /** The gold button by key or mouse: the focus goes to the answer that is wanted next. */
  function act(fast = false): void {
    const fromBag = desk.bagPick !== null;
    const row = desk.rowPick;
    desk.act(fast);
    if (desk.ask !== null) focusOn(deed.cancel);
    // The leaf went on to the next upgrade: its row takes over.
    else if (row !== null && desk.rowPick !== null && desk.rowPick !== row) {
      show(goods.row(desk.rowPick), false);
    } else if (!fromBag && !root.contains(document.activeElement)) focusOn(deed.primary, false);
  }

  /** The button beside the gold one; „Koupit další“ asks first, and „Zrušit“ is the safe answer. */
  function actSecond(): void {
    const kept = desk.bought !== null;
    desk.actSecond();
    if (desk.ask !== null) focusOn(deed.cancel);
    // „Nechat v batohu“ now says „Koupit a nasadit“: the focus goes back to the goods.
    else if (kept) focusOn(goods.row(desk.rowPick ?? ''), false);
  }

  const rowOf = (event: Event) =>
    event.target instanceof Element ? event.target.closest<HTMLElement>('.shop-row') : null;
  const cellOf = (event: Event) => {
    const cell =
      event.target instanceof Element ? event.target.closest<HTMLElement>('.shop-cell') : null;
    return cell ? Number(cell.dataset.index) : -1;
  };

  goods.list.addEventListener('click', (event) => {
    const id = rowOf(event)?.dataset.row;
    if (id === undefined || desk.busy) return;
    if (event.detail === 2) {
      if (desk.rowPick === id && desk.bought === null && desk.ask === null) act(true);
    } else if (event.detail < 2) pickRow(id, event.detail === 0);
  });
  // A purchase comes back for a fifth of its price only, so the right button just picks a ware.
  goods.list.addEventListener('contextmenu', (event) => {
    const id = rowOf(event)?.dataset.row;
    if (id !== undefined && !desk.busy) pickRow(id, false);
  });
  /** Takes the thing of a cell into the sale list or out of it. */
  function toggleCell(index: number, ring: boolean): boolean {
    const entry = entryAt(index);
    if (!entry || desk.busy) return false;
    desk.toggleInSale(entry.instanceId);
    show(bag.cells[index], ring);
    return true;
  }
  let menuPressMs = Number.NEGATIVE_INFINITY;
  bag.grid.addEventListener('click', (event) => {
    const index = cellOf(event);
    if (desk.busy || !entryAt(index)) return;
    const onTick = event.target instanceof Element && event.target.closest('.shop-cell__tick');
    if (desk.isListing || onTick || event.ctrlKey || event.metaKey) {
      // The second half of a double click would take the thing out again.
      const first = event.detail < 2 && event.timeStamp - menuPressMs > SAME_PRESS_MS;
      if (first) toggleCell(index, event.detail === 0);
      return;
    }
    if (event.detail === 2) {
      if (desk.bagPick === entryAt(index)?.instanceId && desk.ask === null) act();
    } else if (event.detail < 2) pickCell(index, event.detail === 0);
  });
  bag.grid.addEventListener('contextmenu', (event) => {
    // A long press of a finger is no right button: it must not sell.
    if (desk.busy || event.pointerType === 'touch') return;
    if (desk.isListing || event.ctrlKey) {
      // Ctrl + click of a Mac is the right button: it must not sell at once.
      if (event.ctrlKey) menuPressMs = event.timeStamp;
      toggleCell(cellOf(event), false);
    } else if (pickCell(cellOf(event), false)) act();
  });
  root.addEventListener('contextmenu', (event) => event.preventDefault());

  // --- keyboard -----------------------------------------------------------------------------------------

  const setAlt = (on: boolean) => root.classList.toggle('is-alt', on);
  const onKeyUp = (event: KeyboardEvent) => {
    // M4.16: macOS sends no keyup for a key released while Cmd is held.
    if (event.key === 'Alt' || event.key === 'Meta') setAlt(false);
  };
  const onBlur = () => setAlt(false);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);

  /** The bag as a tab of the narrow room must be shown before a cell can have the focus. */
  function showBag(): void {
    if (bag.element.offsetParent === null) desk.setTab('bag');
  }
  function showGoods(): void {
    if (goods.element.offsetParent === null) desk.setTab('wares');
  }

  function enterBag(): void {
    if (desk.busy) return;
    showBag();
    const picked = bag.cells.findIndex((_, index) => entryAt(index)?.instanceId === desk.bagPick);
    const first = bag.cells.findIndex((_, index) => entryAt(index) !== undefined);
    if (desk.isListing) {
      show(bag.cells[Math.max(first, 0)], true);
      return;
    }
    if (!pickCell(picked >= 0 ? picked : first, true)) focusOn(bag.cells[0]);
  }

  /** The row the player came from, else the first one. */
  let lastRow: string | null = null;
  function enterGoods(): void {
    showGoods();
    const ids = desk.rowIds;
    const id = lastRow !== null && ids.includes(lastRow) ? lastRow : ids[0];
    if (id !== undefined) pickRow(id, true);
  }

  function bagKey(key: GridKey): void {
    const occupied = bag.cells.flatMap((_, index) => (entryAt(index) ? [index] : []));
    const focused = bag.cells.findIndex((cell) => cell === document.activeElement);
    const picked = bag.cells.findIndex((_, index) => entryAt(index)?.instanceId === desk.bagPick);
    const next = nextCell(occupied, Math.max(focused, picked, 0), key, bag.columns());
    if (desk.isListing) {
      if (next === 'leave') focusOn(deed.element.querySelector<HTMLElement>('.sale-pick'));
      else if (next !== null) show(bag.cells[next], true);
      return;
    }
    if (next === 'leave') enterGoods();
    else if (next !== null) pickCell(next, true);
  }

  function listKey(key: GridKey): void {
    if (key === 'ArrowLeft') return;
    if (key === 'ArrowRight') {
      lastRow = desk.rowPick;
      enterBag();
      return;
    }
    const step = ({ ArrowUp: -1, ArrowDown: 1, Home: 'first', End: 'last' } as const)[key];
    const id = desk.rowAt(step);
    if (id !== null) pickRow(id, true);
  }

  const isGridKey = (key: string): key is GridKey =>
    ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key);

  /** `+` and `−` of any layout; the digits of the Czech upper row stay with the action bar. */
  function countStep(event: KeyboardEvent): -1 | 1 | null {
    if (event.code === 'NumpadAdd' || event.code === 'Equal') return 1;
    if (event.code === 'NumpadSubtract' || event.code === 'Minus') return -1;
    if (event.code.startsWith('Digit')) return null;
    return event.key === '+' ? 1 : event.key === '-' ? -1 : null;
  }

  function key(event: KeyboardEvent): KeyUse {
    const focused = document.activeElement;
    if (event.key === 'Alt') {
      setAlt(true);
      return 'used';
    }
    if (event.key === 'Tab') {
      stepFocus(root, event.shiftKey);
      return 'used';
    }
    if (focused !== null && focused === deed.input) {
      if (event.key !== 'Enter') return 'native';
      deed.input?.blur();
      act();
      if (desk.ask === null) focusOn(deed.primary);
      return 'used';
    }
    // The pieces of a line of the sale list: `Enter` takes the number.
    if (focused instanceof HTMLInputElement && root.contains(focused)) {
      if (event.key !== 'Enter') return 'native';
      focused.blur();
      focusOn(focused);
      return 'used';
    }
    if (isGridKey(event.key)) {
      if (desk.busy) return 'used';
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        const tab = strip.beside(event.key === 'ArrowLeft' ? -1 : 1);
        if (tab !== null) {
          desk.setTab(tab);
          strip.focus(tab);
          return 'used';
        }
      }
      if (desk.isListing && bag.grid.contains(focused)) bagKey(event.key);
      else if (desk.layer !== 'window') stepAnswers(event.key);
      else if (
        bag.element.contains(focused) ||
        (desk.bagPick !== null && !goods.element.contains(focused))
      ) {
        bagKey(event.key);
      } else listKey(event.key);
      return 'used';
    }
    if (event.key === 'Enter' || event.key === ' ') {
      const cell = bag.cells.findIndex((node) => node === focused);
      if (cell >= 0 && (desk.isListing || (event.shiftKey && event.key === 'Enter'))) {
        toggleCell(cell, true);
        return 'used';
      }
      if (pressesButton(root)) return 'native';
      if (event.key === ' ') return root.contains(focused) ? 'used' : 'pass';
      act();
      return 'used';
    }
    const step = countStep(event);
    if (step !== null) {
      if (!desk.countable) return 'pass';
      desk.setQty(desk.qty + step);
      return 'used';
    }
    return 'pass';
  }

  function escape(): boolean {
    const { layer } = desk;
    if (layer === 'window') return false;
    if (layer === 'question') {
      desk.cancelAsk();
      focusOn(deed.primary);
    } else {
      desk.closeSale();
      focusOn(bag.saleButton);
    }
    return true;
  }

  /** Arrows while the leaf asks or lists: from one of its buttons to the next. */
  function stepAnswers(gridKey: GridKey): void {
    stepFocus(deed.element, gridKey === 'ArrowUp' || gridKey === 'ArrowLeft');
  }

  return {
    element: root,
    get layer() {
      return desk.layer;
    },
    open(shop, first, takeFocus) {
      if (first) {
        opened = true;
        const room = root.parentElement?.clientWidth ?? 0;
        bag.setPrices(room >= LARGE_ROOM_PX);
        resized.observe(root);
      }
      desk.open(shop.offers, shop.buyback, first);
      if (!first) return;
      const row = desk.rowPick === null ? null : goods.row(desk.rowPick);
      row?.scrollIntoView({ block: 'nearest' });
      if (takeFocus) focusOn(row ?? goods.list);
    },
    setBuyback: (entries) => desk.setBuyback(entries),
    settled(outcome) {
      const wasBag = bag.element.contains(document.activeElement);
      const wasDeed = deed.element.contains(document.activeElement);
      desk.settled(outcome);
      // The pressed button now says something else („Koupit a nasadit“ → „Koupit další“): the next
      // `Enter` belongs to the gold button, or to the list when there is none.
      if (wasDeed && outcome.kind === 'done') {
        const { primary } = deed;
        focusOn(primary && !primary.hidden ? primary : goods.row(desk.rowPick ?? ''), false);
      }
      const { activeElement } = document;
      if (wasBag && activeElement instanceof HTMLElement && activeElement.matches('.shop-cell')) {
        // The sold cell is empty now: the keyboard stays beside it, the leaf offers the undo.
        const at = bag.cells.findIndex((cell) => cell === activeElement);
        bag.cells.forEach((cell, index) => (cell.tabIndex = index === at ? 0 : -1));
      }
    },
    refresh: () => desk.refresh(),
    escape,
    focusBag: enterBag,
    key,
    destroy() {
      unsubscribe();
      resized.disconnect();
      deed.destroy();
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    },
  };
}
