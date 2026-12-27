/**
 * M6.5 (ADR 0083, docs/modules/client-chest.md): the window of the chests: chest | leaf | bag under the head with the keeper, in the
 * frame, the columns and the sizes of the trade window (`ui/shop/shop.css`; `chest.css` has only what differs). It connects the
 * state (`chest/chest-desk.ts`) with mouse, finger, keyboard and drag; it decides nothing about a move.
 *
 * Mouse: click picks, double click and the right button move the whole stack to the other side, with `Shift` half of it. A finger
 * taps, taps twice, and drags; a long press is no right button.
 */
import '../ledger/ledger.css';
import '../shop/shop.css';
import './chest.css';
import type { ItemCatalog, NpcGuideEntry } from '@ronnage/content-schema';
import type { ChestDeltaMessage, ChestOpenMessage, ChestRejectedMessage } from '@ronnage/protocol';
import { ChestDesk, type ChestSideId, type ChestTab, type DropPlace } from '../../chest/chest-desk';
import { gridStep } from '../../chest/chest-keys';
import { chestSlotKey } from '../../chest/chest-model';
import { wornGearOf } from '../../inventory/gear-sets';
import { ChestNet } from '../../chest/chest-net';
import type { QuickPick } from '../../chest/chest-rules';
import type { Translate } from '../../i18n/translator';
import { keyText } from '../../input/keymap';
import { isTouchMode } from '../../input/touch-mode';
import {
  bagIndexOf,
  bagSlotKey,
  equipSlotKey,
  type InventoryEntry,
  type InventoryModel,
} from '../../inventory/inventory-model';
import type { InventoryNet, InventorySend } from '../../inventory/inventory-net';
import { catalogItem } from '../../inventory/item-catalog';
import { rarityColor } from '../../inventory/loot-model';
import type { MutationBudget } from '../../inventory/mutation-budget';
import type { NeededItems } from '../../npc/contracts';
import type { GridKey } from '../../shop/bag-grid';
import { WORN_ORDER, wornFor } from '../../shop/shop-model';
import type { DragLayer, DragPayload } from '../drag';
import { EQUIP_SLOT_ICONS, itemIcon } from '../inventory/item-icons';
import {
  bindShort,
  closeButton,
  coin,
  emptySlot,
  focusOn,
  frame,
  h,
  itemSlot,
  keyCap,
  lineIcon,
  niche,
  num,
  path,
  pennant,
  pressesButton,
  s,
  setKids,
  setOff,
  setRarity,
  setText,
  setVars,
  stepFocus,
  tabStrip,
  textButton,
  type KeyUse,
} from '../ledger';
import { createThingGrid, type ThingGrid } from './chest-grid';
import { createChestLeaf } from './chest-leaf';

/** Two taps on one thing within this time (ms) are a double click; Safari on a phone does not count them itself. */
const DOUBLE_TAP_MS = 350;
/** The pointer of the leaf stays this far from its ends (px). */
const POINTER_MARGIN = 26;

export interface ChestWindowOptions {
  t: Translate;
  person: Pick<NpcGuideEntry, 'id' | 'nameKey' | 'role' | 'roleKey'>;
  catalog: ItemCatalog;
  bag: {
    readonly model: InventoryModel;
    readonly net: Pick<InventoryNet, 'move' | 'busy'>;
    readonly budget: MutationBudget;
  };
  needed: NeededItems;
  level: () => number;
  /** R2.4: own class, for the words of a set; null = not known. */
  classId: string | null;
  send: InventorySend;
  drag: DragLayer;
  /** The tab the last window was left on. */
  tab: ChestTab;
  coins: () => void;
  close: () => void;
}

export interface ChestWindow {
  readonly element: HTMLElement;
  readonly tab: ChestTab;
  /** `chest_open`; the first one fills the window (it must be in the document already). */
  open(message: ChestOpenMessage, takeFocus: boolean): void;
  /** False = the change does not follow the known one. */
  delta(message: ChestDeltaMessage): boolean;
  rejected(message: ChestRejectedMessage): void;
  refresh(): void;
  key(event: KeyboardEvent): KeyUse;
  /** `Esc`: a search is cleared first; false = the window itself. */
  escape(): boolean;
  focusBag(): void;
  destroy(): void;
}

export function createChestWindow(options: ChestWindowOptions): ChestWindow {
  const { t, catalog, person, drag } = options;
  const { model } = options.bag;
  const root = frame('shop-window chest-window', t('ui.chest.title'));
  root.dataset.testid = 'chest-window';
  let opened = false;

  const net: ChestNet = new ChestNet({
    send: options.send,
    npcId: person.id,
    budget: options.bag.budget,
    bagBusy: () => options.bag.net.busy,
    revision: (chest) => desk.chests.revision(chest),
    check: (request) => desk.check(request),
    changed: () => draw(),
    settled: (request, refused) => desk.settled(request, refused),
  });
  const desk: ChestDesk = new ChestDesk({
    catalog,
    bag: model,
    needed: options.needed,
    level: options.level,
    ask: (request) => net.ask(request),
    moveInBag(from, to) {
      if (!net.busy) options.bag.net.move(from, to);
    },
    carries: (id) => net.carries(id),
    wordsOf: (item) => [
      t(item.nameKey),
      t(`ui.inventory.type.${item.type}`),
      t(`ui.inventory.rarity.${item.rarity}`),
      item.slot === null ? '' : t(`ui.inventory.slot.${item.slot}`),
    ],
    changed: () => draw(),
    coins: options.coins,
  });
  desk.setTab(options.tab === 'bag' ? 'own' : options.tab);

  // --- dragging -------------------------------------------------------------------------------------------

  let dragged: InventoryEntry | null = null;
  let half = false;
  /** Its own listener comes before those of the drag: it stands on the window since the window opened. */
  const onPointer = (event: PointerEvent) => {
    half = event.shiftKey;
  };
  const from = ({ fromBag, fromChest }: DragPayload): ChestSideId | null =>
    fromBag !== undefined ? 'bag' : fromChest !== undefined ? 'chest' : null;
  const dropOn = (place: DropPlace) => {
    if (dragged) desk.drop(dragged, place, half ? 'half' : 'all');
  };
  const gridOf = (side: ChestSideId, label: string): ThingGrid => {
    const slotOf = side === 'bag' ? bagSlotKey : chestSlotKey;
    return createThingGrid({
      t,
      catalog,
      label,
      needed: side === 'bag' ? options.needed : null,
      drag,
      slotOf,
      at: (slot) => desk.at(slot),
      payload: ({ slot }) =>
        side === 'bag' ? { entry: null, fromBag: slot } : { entry: null, fromChest: slot },
      started: (entry) => {
        dragged = entry;
        root.classList.add('is-dragging-thing');
      },
      ended: () => {
        dragged = null;
        root.classList.remove('is-dragging-thing');
      },
      accepts: (payload, slot) => {
        const source = from(payload);
        // On its own side only another place means something.
        return source !== null && (source !== side || (slot !== null && slot !== dragged?.slot));
      },
      drop: (slot) => dropOn({ side: side === 'bag' ? 'bag' : desk.chest, slot }),
    });
  };

  // --- parts ----------------------------------------------------------------------------------------------

  const quip = h('p', 'shop-quip');
  const purse = h('span');
  const strip = tabStrip<ChestTab>(
    t('ui.chest.title'),
    [
      { id: 'own', text: t('ui.chest.own') },
      { id: 'shared', text: t('ui.chest.shared') },
      { id: 'bag', text: t('ui.chest.bag'), className: 'shop-tab--bag' },
    ],
    (tab) => {
      desk.setTab(tab);
      chestGrid.element.scrollTop = 0;
    },
  );
  const unbindTabs = (['own', 'shared', 'bag'] as const).flatMap((id) => {
    const tab = strip.element.querySelector<HTMLElement>(`[data-tab="${id}"]`);
    if (!tab) return [];
    return drag.target(tab, {
      accepts: (payload) => from(payload) === (id === 'bag' ? 'chest' : 'bag'),
      over: (on) => tab.classList.toggle('is-target', on),
      drop: () => dropOn({ side: id, slot: null }),
    });
  });

  const search = h('input', '', {
    type: 'text',
    autocomplete: 'off',
    spellcheck: 'false',
    maxlength: 40,
    placeholder: t('ui.chest.search'),
    'aria-label': t('ui.chest.search'),
  });
  search.dataset.testid = 'chest-search';
  search.addEventListener('input', () => {
    desk.search(search.value);
    // What is found may lie under the edge, and everything in sight is dim.
    for (const [grid, side] of [
      [chestGrid, 'chest'],
      [bagGrid, 'bag'],
    ] as const) {
      const hit = grid.occupied().find((index) => {
        const entry = desk.at(slotOf(side, index));
        return entry !== undefined && desk.hit(entry.itemId) === true;
      });
      if (hit !== undefined) grid.cell(hit)?.scrollIntoView({ block: 'nearest' });
    }
  });
  const wipe = h(
    'button',
    'chest-search__wipe',
    { type: 'button', 'aria-label': t('ui.chest.search_clear') },
    lineIcon('close'),
  );
  wipe.addEventListener('click', () => clearSearch());
  const glass = s(
    'svg',
    { viewBox: '0 0 24 24', class: 'rl-icon', 'aria-hidden': true },
    path('M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13Zm4.8 11.3L20.5 20.5', {
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2.2,
      'stroke-linecap': 'round',
    }),
  );
  const sort = textButton('iron', () => desk.sort(), t('ui.chest.sort'));
  sort.dataset.testid = 'chest-sort';
  const rule = h('span');
  const ruleLine = h('p', 'chest-rule', {}, lineIcon('lock'), rule);
  const stored = h('span');
  const goldLabel = h('span');
  const gold = h(
    'button',
    'chest-gold',
    { type: 'button' },
    goldLabel,
    h('span', 'rl-money', {}, stored, coin()),
  );
  gold.dataset.testid = 'chest-gold';
  gold.addEventListener('click', () => {
    if (desk.chest === 'own') chestGrid.element.scrollTop = 0;
    desk.choose({ side: 'gold' });
    // On a tablet the field would call the keyboard at once.
    if (isTouchMode()) return;
    focusOn(leaf.input, false);
    leaf.input?.select();
  });

  const chestGrid = gridOf('chest', t('ui.chest.title'));
  const chest = h(
    'div',
    'shop-col shop-wares',
    {},
    h('div', 'chest-tools', {}, h('label', 'chest-search', {}, glass, search, wipe), sort),
    ruleLine,
    chestGrid.element,
    gold,
  );
  const leaf = createChestLeaf({
    t,
    catalog,
    desk,
    enterKey: keyText('Enter', t),
    worn: (item) => wornFor(item, model, catalog),
    classId: options.classId,
    gear: () => wornGearOf(model),
    act: () => act(),
  });

  const bagGrid = gridOf('bag', t('ui.chest.bag'));
  const fill = h('span', 'shop-bag__count');
  const worn = h('ul', 'shop-worn__row');
  const quick = (kind: QuickPick, key: string) => {
    const count = h('span', 'rl-btn__amount');
    const button = textButton(
      'iron',
      () => desk.quick(kind),
      h('span', 'rl-btn__label', {}, t(key)),
      count,
    );
    button.dataset.testid = `chest-${kind}`;
    return { kind, button, count };
  };
  const quicks = [
    quick('materials', 'ui.chest.put_materials'),
    quick('stacks', 'ui.chest.fill_stacks'),
  ];
  const bag = h(
    'div',
    'shop-col shop-bag',
    {},
    h('div', 'shop-bag__head', {}, h('h3', '', {}, t('ui.chest.bag')), fill),
    bagGrid.element,
    h('div', 'shop-worn', {}, h('h4', '', {}, t('ui.shop.worn_row')), worn),
    h(
      'div',
      'shop-bag__foot chest-quick',
      {},
      quicks.map(({ button }) => button),
    ),
  );

  const hint = (keys: string, words: string) => h('span', '', {}, keyCap(keys), t(words));
  root.append(
    niche(person, 'rl-niche--shop'),
    h(
      'header',
      `shop-head cloth--${person.role}`,
      {},
      h(
        'div',
        'shop-head__who',
        {},
        h('h2', 'rl-title', {}, bindShort(t(person.nameKey))),
        pennant(person, t),
      ),
      quip,
      h(
        'div',
        'shop-purse',
        { title: t('ui.shop.purse') },
        h('span', 'shop-purse__label', {}, t('ui.shop.purse')),
        h('span', 'rl-money', {}, purse, coin()),
      ),
      closeButton(t('ui.chest.close'), options.close),
    ),
    strip.element,
    chest,
    leaf.element,
    bag,
    h(
      'footer',
      'shop-keys',
      { 'aria-hidden': true },
      hint('↑ ↓ ← →', 'ui.shop.hint_move'),
      hint(keyText('Enter', t), 'ui.chest.hint_move'),
      hint(`Shift + ${keyText('Enter', t)}`, 'ui.chest.hint_half'),
      hint(keyText('Escape', t), 'ui.shop.hint_back'),
      h('span', 'shop-keys__free', {}, t('ui.chest.hint_dbl')),
    ),
  );

  // --- drawing ----------------------------------------------------------------------------------------------

  let wornSign = '';
  function drawWorn(): void {
    const pieces = WORN_ORDER.map((slot) => ({ slot, entry: model.at(equipSlotKey(slot)) }));
    const sign = pieces.map(({ entry }) => entry?.itemId ?? '').join();
    if (sign === wornSign) return;
    wornSign = sign;
    setKids(
      worn,
      pieces.map(({ slot, entry }) => {
        const item = entry && catalogItem(catalog, entry.itemId);
        const words = `${t(`ui.inventory.slot.${slot}`)}: ${item ? t(item.nameKey) : t('ui.inventory.empty_slot')}`;
        const place = h(
          'li',
          '',
          { title: words },
          item ? itemSlot(item) : emptySlot(itemIcon(EQUIP_SLOT_ICONS[slot], 'item-icon')),
          h('span', 'rl-sr', {}, words),
        );
        if (item) setRarity(place, rarityColor(catalog, item.rarity));
        return place;
      }),
    );
  }

  /** Where the keyboard acted: when the thing is gone, the next one there is picked. */
  let resume: { side: ChestSideId; index: number } | null = null;

  function draw(): void {
    if (!opened) return;
    if (resume && desk.pick === null) {
      const { side, index } = resume;
      resume = null;
      const next = desk.neighbour(side, index);
      if (next) {
        pickThing(side, next.slot, true);
        return;
      }
    }
    root.dataset.tab = desk.tab;
    root.dataset.chest = desk.chest;
    root.setAttribute('aria-busy', String(net.busy));
    setText(quip, bindShort(t(`ui.chest.${desk.chest}_note`)));
    setText(purse, num(model.currency));
    strip.select(desk.tab);
    const { chests } = desk;
    for (const tab of ['own', 'shared', 'bag'] as const) {
      const [used, slots] =
        tab === 'bag'
          ? [model.usedBagSlots, model.bagSlots]
          : [chests.entries(tab).length, chests.slots(tab)];
      const hits = desk.hits(tab);
      strip.count(tab, hits === null ? t('ui.chest.used', { used, slots }) : num(hits));
    }
    const hits = desk.hits('bag');
    root.toggleAttribute('data-search', hits !== null);
    setText(
      fill,
      hits === null
        ? t('ui.chest.used', { used: model.usedBagSlots, slots: model.bagSlots })
        : t('ui.chest.hits', { count: hits }),
    );
    wipe.hidden = desk.query === '';
    setOff(sort, desk.things('chest').length < 2);
    ruleLine.hidden = desk.rule === null;
    if (desk.rule) setText(rule, bindShort(t(desk.rule.key, desk.rule.params)));
    // Under the own chest only for fingers: the page of a computer stays as it was.
    gold.hidden = desk.chest === 'own' && !isTouchMode();
    setText(goldLabel, t(desk.chest === 'own' ? 'ui.chest.gold_shared' : 'ui.chest.gold'));
    gold.setAttribute('aria-pressed', String(desk.pick?.side === 'gold'));
    setText(stored, num(chests.currency('shared')));

    const pickedOn = (side: ChestSideId) => (desk.pick?.side === side ? desk.pick.id : null);
    const both = {
      fresh: desk.fresh,
      hit: (itemId: string) => desk.hit(itemId),
      waits: (id: string) => net.carries(id),
    };
    chestGrid.update({
      ...both,
      places: chests.places(desk.chest),
      slots: chests.slots(desk.chest),
      picked: pickedOn('chest'),
    });
    bagGrid.update({
      ...both,
      places: model.bagSlots,
      slots: model.bagSlots,
      picked: pickedOn('bag'),
    });
    for (const { kind, button, count } of quicks) {
      const { lines, left } = desk.quickOf(kind);
      setText(count, lines.length > 0 ? num(lines.length) : '');
      setOff(button, desk.rule !== null || lines.length + left === 0);
    }
    drawWorn();
    const { activeElement } = document;
    const onLeaf = leaf.element.contains(activeElement);
    leaf.update();
    // The page with the focus is gone: the keys stay in the window.
    if (onLeaf && !root.contains(document.activeElement)) focusOn(leaf.primary ?? root, false);
    aim();
  }

  /** The bronze pointer on the edge of the leaf shows where the thing on it lies. */
  function aim(): void {
    const { paper } = leaf;
    const { pick } = desk;
    if (!paper || !pick || pick.side === 'gold' || paper.offsetHeight === 0) return;
    const grid = (pick.side === 'bag' ? bagGrid : chestGrid).element;
    const box = grid.querySelector('[aria-selected="true"]')?.getBoundingClientRect();
    const area = grid.getBoundingClientRect();
    const sheet = paper.getBoundingClientRect();
    const middle = box ? box.top + box.height / 2 : 0;
    const reach = Math.min(area.bottom, sheet.bottom);
    const seen = box !== undefined && box.height > 0 && middle > area.top && middle < reach;
    paper.classList.toggle('has-no-aim', !seen);
    if (!seen) return;
    paper.classList.toggle('aims-right', box.left > sheet.left);
    const y = ((middle - sheet.top) * paper.offsetHeight) / sheet.height;
    const end = paper.offsetHeight - POINTER_MARGIN;
    setVars(paper, { '--aim': `${Math.max(POINTER_MARGIN, Math.min(end, y))}px` });
  }
  const resized = new ResizeObserver(() => draw());
  const unsubscribe = model.subscribe(() => {
    if (opened) desk.refresh();
  });

  // --- picking and moving ---------------------------------------------------------------------------------

  const sideOf = (node: EventTarget | null): { side: ChestSideId; index: number } | null => {
    for (const side of ['chest', 'bag'] as const) {
      const index = (side === 'bag' ? bagGrid : chestGrid).indexOf(node);
      if (index >= 0) return { side, index };
    }
    return null;
  };
  const slotOf = (side: ChestSideId, index: number) =>
    side === 'bag' ? bagSlotKey(index) : chestSlotKey(index);

  function pickThing(side: ChestSideId, slot: string, ring: boolean): void {
    const entry = desk.at(slot);
    if (!entry) return;
    desk.choose({ side, id: entry.instanceId });
    const index = bagIndexOf(slot) ?? Number(slot.split(':')[1]);
    const cell = (side === 'bag' ? bagGrid : chestGrid).cell(index);
    focusOn(cell, ring);
    if (ring) cell?.scrollIntoView({ block: 'nearest' });
  }

  function act(share?: 'half'): void {
    const at = sideOf(document.activeElement);
    resume = at;
    if (share && desk.pick && desk.pick.side !== 'gold') {
      desk.transfer(desk.pick.side, desk.pick.id, share);
    } else desk.act();
    if (!net.busy) resume = null;
  }

  let tapped: { id: string; atMs: number } | null = null;
  const onClick = (event: MouseEvent) => {
    const at = sideOf(event.target);
    const entry = at && desk.at(slotOf(at.side, at.index));
    if (!at || !entry) return;
    const { instanceId: id } = entry;
    const twice =
      tapped?.id === id && (event.detail === 2 || event.timeStamp - tapped.atMs < DOUBLE_TAP_MS);
    tapped = twice ? null : { id, atMs: event.timeStamp };
    if (twice) desk.transfer(at.side, id);
    else if (event.detail < 2) pickThing(at.side, entry.slot, event.detail === 0);
  };
  root.addEventListener('click', onClick);
  root.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    const at = sideOf(event.target);
    const entry = at && desk.at(slotOf(at.side, at.index));
    // A long press of a finger is the beginning of a drag.
    if (!at || !entry || event.pointerType === 'touch') return;
    desk.transfer(at.side, entry.instanceId, event.shiftKey ? 'half' : 'all');
  });
  window.addEventListener('pointermove', onPointer, true);
  window.addEventListener('pointerup', onPointer, true);

  // --- keyboard ---------------------------------------------------------------------------------------------

  /** Goes into a grid: to the picked thing, the first one, or its empty first place. */
  function enter(side: ChestSideId): void {
    const grid = side === 'bag' ? bagGrid : chestGrid;
    if (grid.element.offsetParent === null) desk.setTab(side === 'bag' ? 'bag' : desk.chest);
    const { pick } = desk;
    const index =
      grid.occupied().find((at) => {
        const id = desk.at(slotOf(side, at))?.instanceId;
        return pick?.side === side && pick.id === id;
      }) ?? grid.occupied()[0];
    if (index === undefined) focusOn(grid.cell(0));
    else pickThing(side, slotOf(side, index), true);
  }

  function arrow(key: GridKey): void {
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const tab = strip.beside(key === 'ArrowLeft' ? -1 : 1);
      if (tab !== null) {
        desk.setTab(tab);
        strip.focus(tab);
        return;
      }
    }
    const at = sideOf(document.activeElement);
    if (!at) {
      enter(desk.pick?.side === 'bag' ? 'bag' : 'chest');
      return;
    }
    const grid = at.side === 'bag' ? bagGrid : chestGrid;
    const next = gridStep(grid.occupied(), at.index, key, grid.columns(), at.side);
    if (next === 'over') enter(at.side === 'bag' ? 'chest' : 'bag');
    else if (next !== null) pickThing(at.side, slotOf(at.side, next), true);
  }

  const isGridKey = (key: string): key is GridKey =>
    ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key);

  /** `+` and `−` of any layout; the digits of the Czech upper row stay with the action bar. */
  function stepOf(event: KeyboardEvent): -1 | 1 | null {
    if (event.code === 'NumpadAdd' || event.code === 'Equal') return 1;
    if (event.code === 'NumpadSubtract' || event.code === 'Minus') return -1;
    return null;
  }

  function key(event: KeyboardEvent): KeyUse {
    const focused = document.activeElement;
    if (event.key === 'Tab') {
      stepFocus(root, event.shiftKey);
      return 'used';
    }
    if (focused === search) {
      if (event.key !== 'Enter' && event.key !== 'ArrowDown') return 'native';
      const hit = chestGrid.occupied().find((index) => {
        const entry = desk.at(chestSlotKey(index));
        return entry && desk.hit(entry.itemId) !== false;
      });
      if (hit === undefined) enter('chest');
      else pickThing('chest', chestSlotKey(hit), true);
      return 'used';
    }
    if (focused !== null && focused === leaf.input) {
      if (event.key !== 'Enter') return 'native';
      act();
      return 'used';
    }
    if (isGridKey(event.key)) {
      arrow(event.key);
      return 'used';
    }
    if (event.key === 'Enter' || event.key === ' ') {
      if (pressesButton(root)) return 'native';
      if (event.key === ' ') return root.contains(focused) ? 'used' : 'pass';
      act(event.shiftKey ? 'half' : undefined);
      return 'used';
    }
    const step = stepOf(event);
    return step !== null && leaf.step(step) ? 'used' : 'pass';
  }

  function clearSearch(): void {
    search.value = '';
    desk.search('');
    focusOn(search, false);
  }

  return {
    element: root,
    get tab() {
      return desk.chest;
    },
    open(message, takeFocus) {
      const first = !opened;
      opened = true;
      desk.open(message);
      net.onOpen();
      if (!first) return;
      resized.observe(root);
      if (takeFocus) focusOn(root);
    },
    delta(message) {
      const applied = desk.delta(message);
      net.onDelta(message);
      return applied;
    },
    rejected(message) {
      if (message.action === 'open') desk.refused(message);
      else net.onRejected(message);
    },
    refresh: () => desk.refresh(),
    key,
    escape() {
      if (desk.query === '') return false;
      clearSearch();
      return true;
    },
    focusBag: () => enter('bag'),
    destroy() {
      if (dragged) drag.cancel();
      opened = false;
      net.reset();
      unsubscribe();
      resized.disconnect();
      for (const unbind of unbindTabs) unbind();
      chestGrid.destroy();
      bagGrid.destroy();
      window.removeEventListener('pointermove', onPointer, true);
      window.removeEventListener('pointerup', onPointer, true);
    },
  };
}
