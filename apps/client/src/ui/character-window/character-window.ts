/**
 * M4.14 (docs/milestones/M4.14.md §6, ADR 0047): the character window – stats, the live figure
 * between the equipment places and the bag in one NON-MODAL HUD window (the world runs on, the
 * action bar stays usable). It replaces the M4 stats panel and the M5 inventory overlay.
 *
 * Everything is drawn from the server's messages (`InventoryModel`, `stats`, `progress`): no
 * optimistic state, one request at a time (`InventoryNet`). Interaction:
 * - hover / focus of an item: tooltip with comparison, ▲/▼ beside the stats it would change; for a finger (M6.7) both
 *   belong to the chosen item, a tap on the tooltip puts it away;
 * - double or right click: equip / unequip / use; click: selects (action row under the bag);
 * - drag: bag ↔ bag, bag → anywhere on the figure column (goes to its own place), equipment → bag,
 *   a usable item → action bar (`ui/drag`, M4.16: pointer events);
 * - an item the class or level rules out is answered here with the server's text, nothing is sent;
 * - dead: the window can be read, dragging and actions are off.
 *
 * Keyboard: the opened section gets the focus as a container, so every key still drives the world
 * (Enter opens the chat, Tab picks a target); Shift+Tab steps from there into the section. While a
 * control inside has the focus the window keeps only its own keys (`isWindowKey`). A mouse press
 * never leaves the focus on a control.
 */
import './character-window.css';
import type { GearSet, ItemCatalog, ItemCatalogEntry } from '@ronnage/content-schema';
import {
  EQUIP_SLOTS,
  type EquipSlotName,
  type ProgressMessage,
  type StatsMessage,
} from '@ronnage/protocol';
import { ownBranchKey } from '../../answers/branch-name';
import { buckleSum, stepName } from '../../buckles/buckle-model';
import { ownBuckles, type WornBuckles } from '../../buckles/own-buckles';
import { onOwnStep, ownStep } from '../../party/own-body';
import type { MessageParams, Translate } from '../../i18n/translator';
import { isPhoneMode } from '../../input/phone-mode';
import { isTouchMode } from '../../input/touch-mode';
import type { InventoryHotbarHooks } from '../../inventory/inventory-controller';
import { bakedGearSets } from '../../inventory/gear-sets';
import {
  BUSY_TIMEOUT_MS,
  bagIndexOf,
  bagSlotKey,
  equipNameOf,
  equipSlotKey,
  type InventoryEntry,
  type InventoryModel,
} from '../../inventory/inventory-model';
import type { InventoryNet } from '../../inventory/inventory-net';
import { catalogItem } from '../../inventory/item-catalog';
import { dropIntent } from '../../inventory/panel-rules';
import {
  primaryAction,
  tooltipOf,
  wornGearSets,
  type ItemAction,
  type TooltipView,
  type WornGear,
} from '../../inventory/tooltip-model';
import type { CharacterPreviewSubject } from '../../render/character-preview';
import type { SettingsStore } from '../../settings';
import { timerFraction, type Timer } from '../../skills/skill-state';
import { itemArt } from '../art-icon';
import { bucklesText } from '../buckles/words';
import { el, leftInHud } from '../dom';
import type { DragLayer, DragPayload } from '../drag';
import { icon } from '../icons';
import { withInterfaceToggle } from '../settings/settings-model';
import { createTooltipHost } from '../inventory/item-tooltip';
import { createBagView } from './bag-view';
import {
  BAG_COLUMNS,
  equipMove,
  figureDrop,
  gridMove,
  isWindowKey,
  previewDeltas,
  shortReason,
  unusableReason,
} from './character-window-model';
import { createEquipmentView, type CreateFigure } from './equipment-view';
import { setRoving, writeSlot, type SlotHooks, type SlotView } from './slot-view';
import { createStatsView } from './stats-view';
import {
  CHARACTER_WINDOW_TEST_IDS,
  toggleSection,
  toggleWindow,
  type CharacterWindowSection,
  type CharacterWindowState,
} from './types';

/** How long the asked part of the window glows (ms). */
export const SECTION_GLOW_MS = 600;
/** Refresh of the cooldown sweep while one runs (ms). */
const COOLDOWN_REFRESH_MS = 100;

export interface CharacterWindowOptions {
  t: Translate;
  catalog: ItemCatalog | null;
  /** R2.4: sets of clothes; absent = those of the build. */
  sets?: readonly GearSet[];
  /** V3: the own buckles; absent = what the server said last. */
  buckles?: () => WornBuckles | null;
  model: InventoryModel;
  net: Pick<InventoryNet, 'busy' | 'equip' | 'unequip' | 'move' | 'use'>;
  characterName: string;
  classId: string;
  /** Own class and level (requirements). */
  viewer: () => { classId: string | null; level: number | null };
  /** HUD notice line (an item that cannot be used). */
  notice: (i18nKey: string, params?: MessageParams) => void;
  /** Opens the destroy confirmation above the window. */
  confirmDestroy: (entry: InventoryEntry) => void;
  /** Action bar hooks („Na lištu“, dragging onto the bar). */
  hotbar: InventoryHotbarHooks;
  /** M4.16: dragging of this world visit. */
  drag: DragLayer;
  /** The running shared use cooldown, null = ready. */
  cooldown: () => Timer | null;
  createFigure: CreateFigure;
  /** `tryOn` = item id the figure wears only for a look (M6.5). */
  figureSubject: (tryOn: string | null) => CharacterPreviewSubject | null;
  /** M6.5: the switch at the head place (`interface.hideHead`). */
  settings: SettingsStore;
  /** The × button (the app closes the window like Esc). */
  close: () => void;
  sounds?: { open(): void; close(): void } | null;
}

export interface CharacterWindow {
  /** The layer the window is placed in (`.hud__character-slot`). */
  readonly element: HTMLElement;
  readonly isOpen: boolean;
  /** Rectangle of the open window in client px, null while closed (reads the layout). */
  rect(): DOMRect | null;
  /** Height of the open window in local px (inside the HUD zoom), 0 while closed. */
  readonly height: number;
  /** Left edge of the open window in local px (inside the HUD zoom), `null` while closed. */
  readonly left: number | null;
  /** `C` (`character`) or `I` (`bag`); returns whether the window was opened by this call. */
  toggle(section: CharacterWindowSection): boolean;
  /** The window button; returns whether the window was opened by this call. */
  toggleWindow(): boolean;
  close(): void;
  setStats(stats: StatsMessage): void;
  setProgress(progress: ProgressMessage): void;
  /** Own death: actions off; an open window closes at the moment of death. */
  setDead(dead: boolean): void;
  /** The own look arrived or the level changed: redraws what depends on it. */
  refresh(): void;
  /** The graphics quality changed. */
  resetFigure(): void;
  destroy(): void;
}

export function createCharacterWindow(options: CharacterWindowOptions): CharacterWindow {
  const { t, catalog, model, net } = options;
  let state: CharacterWindowState = { open: false, section: 'character' };
  let stats: StatsMessage | null = null;
  let progress: ProgressMessage | null = null;
  let dead = false;
  /** The selected item follows its instance through equip and unequip. */
  let selected: string | null = null;
  /** Whether it lay in the bag when the player picked it: what was just taken off is not tried on, or it would never look off. */
  let pickedInBag = false;
  let pointed: string | null = null;
  /** R2.4: the sign of the set whose bonuses are shown, null = none. */
  let setSign: HTMLElement | null = null;
  /** The chosen item whose tooltip a finger has put away; the next one brings its own. */
  let tooltipAway: string | null = null;
  let dragged: InventoryEntry | null = null;
  let rovingBag = bagSlotKey(0);
  let rovingEquip = equipSlotKey('head');
  /** The control that had the focus when the window opened (keyboard on the window button). */
  let opener: HTMLElement | null = null;
  let busyTimer: ReturnType<typeof setTimeout> | null = null;
  let glowTimer: ReturnType<typeof setTimeout> | null = null;
  let cooldownTimer: ReturnType<typeof setInterval> | null = null;

  const hooks: SlotHooks = {
    select: (key) => {
      tooltipAway = null;
      setSign = null;
      pick(model.at(key));
      refresh();
    },
    primary: (key) => runPrimary(key),
    point: (key) => {
      pointed = key;
      // The sign may still have the focus of the keyboard; what is pointed at now is newer.
      if (key !== null) setSign = null;
      showPointed();
    },
    payload: (key) => {
      const entry = model.at(key);
      return entry && canAct() ? { entry: barEntryOf(entry), fromBag: key } : null;
    },
    picture: (key) => {
      const entry = model.at(key);
      const icon = itemOf(entry)?.icon ?? 'junk';
      return el('div', {}, entry ? itemArt(entry.itemId, icon) : null);
    },
    finger: (key) => (bagIndexOf(key) !== null && bag.scrolls ? 'aside' : 'move'),
    dragStarted: (payload) => startDrag(payload),
    dragEnded: () => endDrag(),
    canDrop: (key) => bagDrop(key) !== null,
    drop: (key) => {
      const intent = bagDrop(key);
      const entry = dragged;
      if (!intent || !entry || !canAct()) return;
      pick(entry);
      if (intent.kind === 'move') net.move(intent.from, intent.to);
      else if (intent.kind === 'unequip') net.unequip(intent.slot, intent.toSlot);
    },
  };

  const statsView = createStatsView(t);
  const equipment = createEquipmentView({
    t,
    hooks,
    drag: options.drag,
    createFigure: options.createFigure,
    subject: () => options.figureSubject(triedOn()?.id ?? null),
    toggleHead: () => {
      const now = options.settings.get();
      options.settings.set(withInterfaceToggle(now, 'hideHead', !now.interface.hideHead));
    },
    pointSet: (sign) => {
      if (isTouchMode()) return;
      setSign = sign;
      showPointed();
    },
    pressSet: (sign) => {
      if (!isTouchMode()) return;
      setSign = setSign ? null : sign;
      showPointed();
    },
    drop: () => dropOnFigure(),
    dropped: () => {
      if (dragged) perform('equip', dragged);
    },
  });
  const bag = createBagView({
    t,
    catalog,
    hooks,
    drag: options.drag,
    act: (action) => {
      const entry = selectedEntry();
      if (!entry) return;
      if (action !== 'to_bar') {
        perform(action, entry);
        return;
      }
      const barEntry = dead ? null : barEntryOf(entry);
      if (barEntry) options.hotbar.add(barEntry);
    },
  });

  const summary = el('p', { className: 'character-window__summary' });
  const closeButton = el(
    'button',
    {
      className: 'character-window__close',
      attrs: {
        type: 'button',
        'aria-label': t('ui.character_window.close'),
        title: t('ui.character_window.close'),
        'data-testid': CHARACTER_WINDOW_TEST_IDS.close,
      },
    },
    icon('close'),
  );
  closeButton.addEventListener('click', options.close);
  const panel = el(
    'section',
    {
      className: 'hud__panel character-window',
      attrs: {
        role: 'dialog',
        'aria-label': t('ui.character_window.title'),
        'data-testid': CHARACTER_WINDOW_TEST_IDS.window,
        // The window plays its own open and close sounds.
        'data-ui-sound': 'off',
      },
    },
    el(
      'header',
      { className: 'character-window__head' },
      el('h2', { className: 'character-window__title', text: t('ui.character_window.title') }),
      summary,
      closeButton,
    ),
    el(
      'div',
      { className: 'character-window__body' },
      statsView.element,
      equipment.element,
      bag.element,
    ),
  );
  panel.hidden = true;
  const element = el('div', { className: 'hud__character-slot' }, panel);
  // Outside the scrolling panel, so a low window never cuts it.
  const tooltip = createTooltipHost(element, t);
  tooltip.element.addEventListener('click', () => {
    if (setSign) setSign = null;
    else tooltipAway = selected;
    showPointed();
  });

  const allSlots = function* (): Iterable<SlotView> {
    yield* equipment.slots;
    yield* bag.slots;
  };
  const slotOf = (key: string) => [...allSlots()].find((view) => view.key === key);

  // --- items ---------------------------------------------------------------------------------------

  const itemOf = (entry: InventoryEntry | undefined): ItemCatalogEntry | undefined =>
    entry && catalog ? catalogItem(catalog, entry.itemId) : undefined;
  const pick = (entry: InventoryEntry | undefined) => {
    selected = entry?.instanceId ?? null;
    pickedInBag = entry !== undefined && bagIndexOf(entry.slot) !== null;
  };
  const selectedEntry = () => (selected === null ? undefined : model.byInstance(selected));
  /**
   * M6.5: the selected thing lies in the bag and belongs on the body: the figure tries it on, also above its level. Never a
   * thing of another class: there is no such picture on this one, and never what the player has just taken off.
   */
  const triedOn = (): ItemCatalogEntry | null => {
    if (!pickedInBag) return null;
    const entry = selectedEntry();
    const item = itemOf(entry);
    if (!entry || !item || item.slot === null || bagIndexOf(entry.slot) === null) return null;
    return item.classes === null || item.classes.includes(options.classId) ? item : null;
  };
  const canAct = () => !dead && !net.busy;
  const barEntryOf = (entry: InventoryEntry) =>
    bagIndexOf(entry.slot) === null ? null : options.hotbar.entryOf(entry.itemId);
  const wornItems = () =>
    EQUIP_SLOTS.map((slot) => itemOf(model.equipped(slot))).filter((item) => item !== undefined);
  const sets = options.sets ?? bakedGearSets();
  /** R2.4: what the words about sets count; `tried` = the piece the figure only tries on stands in its place. */
  const wornGear = (tried: ItemCatalogEntry | null = null): WornGear => ({
    sets,
    worn: [
      ...wornItems().filter((item) => item.slot !== tried?.slot),
      ...(tried === null ? [] : [tried]),
    ].map(({ id }) => id),
  });

  /** Counts the tried piece only when it may be worn: a set of a higher level is shown on the figure, never promised. */
  const triedGear = (): WornGear => {
    const tried = triedOn();
    return wornGear(tried && !unusableReason(tried, options.viewer()) ? tried : null);
  };

  function perform(action: ItemAction, entry: InventoryEntry): void {
    if (!canAct()) return;
    pick(entry);
    const item = itemOf(entry);
    if ((action === 'equip' || action === 'use') && item) {
      const reason = unusableReason(item, options.viewer());
      if (reason) {
        options.notice(reason.i18nKey, reason.params);
        refresh();
        return;
      }
    }
    switch (action) {
      case 'equip':
        net.equip(entry.instanceId);
        break;
      case 'unequip': {
        const slot = equipNameOf(entry.slot);
        if (slot && (EQUIP_SLOTS as readonly string[]).includes(slot)) {
          net.unequip(slot as EquipSlotName);
        }
        break;
      }
      case 'use':
        net.use(entry.instanceId);
        break;
      case 'destroy':
        options.confirmDestroy(entry);
        break;
    }
    refresh();
  }

  function runPrimary(key: string): void {
    const entry = model.at(key);
    const item = itemOf(entry);
    if (!entry || !item) return;
    const action = primaryAction(item, equipNameOf(entry.slot) !== null);
    if (action) perform(action, entry);
  }

  // --- drag and drop ---------------------------------------------------------------------------------

  function startDrag({ fromBag }: DragPayload): void {
    dragged = (fromBag === undefined ? undefined : model.at(fromBag)) ?? null;
    tooltip.hide();
    // Only the places a drop reaches are lit: hover and selection frames rest meanwhile.
    panel.classList.add('character-window--dragging');
    equipment.showDrop(dropOnFigure());
  }

  function endDrag(): void {
    dragged = null;
    panel.classList.remove('character-window--dragging');
    equipment.showDrop(null);
    for (const view of bag.slots) view.element.classList.remove('inv-slot--target');
    dropPointerFocus();
    showPointed();
  }

  const bagDrop = (key: string) =>
    dragged && !dead ? dropIntent(dragged, key, itemOf(dragged)) : null;
  const dropOnFigure = () =>
    dragged && !dead ? figureDrop(dragged, itemOf(dragged), options.viewer()) : null;

  // --- tooltip and preview ------------------------------------------------------------------------------

  /** V3: the buckle of a place of the body in words, null = it has none. */
  function buckleAt(slot: string | null): { step: number; words: string } | null {
    const own = (options.buckles ?? ownBuckles)();
    const place = EQUIP_SLOTS.find((one) => one === slot);
    const step = (place && own?.steps[place]) ?? 0;
    if (!own || !place || step === 0) return null;
    const stats = bucklesText(buckleSum(own.rules, options.classId, own.steps, place), t);
    return { step, words: t('ui.buckles.worn', { step: stepName(step), stats }) };
  }
  function drawBuckles(): void {
    const own = (options.buckles ?? ownBuckles)();
    const stats = own ? buckleSum(own.rules, options.classId, own.steps) : [];
    statsView.setBuckles(
      stats.length > 0 ? t('ui.buckles.sum', { stats: bucklesText(stats, t) }) : '',
    );
  }

  function drawStep(): void {
    const step = ownStep();
    statsView.setStep(step ? t('ui.party.step_sheet', { level: step.body }) : '');
  }

  function tooltipFor(entry: InventoryEntry, item: ItemCatalogEntry): TooltipView {
    const equipped = equipNameOf(entry.slot) !== null;
    const viewer = options.viewer();
    return tooltipOf(
      {
        ...{ item, qty: entry.qty, equipped, current: equipped ? null : wornInPlaceOf(item) },
        buckle: buckleAt(equipNameOf(entry.slot))?.words ?? null,
      },
      {
        catalog,
        classId: viewer.classId,
        level: viewer.level,
        className: (classId) => t(`${classId}.name`),
        gear: wornGear(),
      },
    );
  }

  const wornInPlaceOf = (item: ItemCatalogEntry) =>
    item.slot === null ? null : (itemOf(model.equipped(item.slot)) ?? null);

  /** Tooltip of the pointed place and the ▲/▼ of the pointed (or dragged) item. A finger points at nothing, it chooses. */
  function showPointed(): void {
    const byFinger = isTouchMode();
    const place = byFinger ? (selectedEntry()?.slot ?? null) : pointed;
    const entry = place === null ? undefined : model.at(place);
    const item = itemOf(entry);
    const anchor = place === null ? undefined : slotOf(place);
    const away = byFinger && tooltipAway === selected;
    const set = setSign && !setSign.hidden ? wornGearSets(triedGear())[0] : undefined;
    if (state.open && !dragged && set && setSign) {
      tooltip.showSet(set, setSign, byFinger ? statsView.element : null);
    } else if (!state.open || dragged || !entry || !item || !anchor || away) {
      tooltip.hide();
    } else if (byFinger) {
      // What belongs on the body is seen on the figure, so its words lie over the stats.
      // On a phone everything does: beside the numbers there is only the worn gear.
      const isWorn = item.slot !== null || isPhoneMode();
      const over = isWorn ? statsView.element : equipment.element;
      tooltip.showOver(tooltipFor(entry, item), anchor.element, over);
    } else tooltip.show(tooltipFor(entry, item), anchor.element);

    const preview = dragged ?? entry;
    const candidate = itemOf(preview);
    if (
      !state.open ||
      !preview ||
      !candidate ||
      candidate.slot === null ||
      bagIndexOf(preview.slot) === null ||
      unusableReason(candidate, options.viewer())
    ) {
      statsView.preview(null);
      return;
    }
    statsView.preview(
      previewDeltas(
        candidate,
        wornInPlaceOf(candidate),
        wornItems(),
        stats?.atkSpeed ?? null,
        wornGear(),
      ),
    );
  }

  // --- drawing -------------------------------------------------------------------------------------------

  function refresh(): void {
    // Closed: nothing is drawn; opening draws the current state.
    if (!state.open) return;
    const busy = net.busy;
    const viewer = options.viewer();
    const branch = ownBranchKey(); // R3
    const className = t(`${options.classId}.name`);
    summary.textContent = t('ui.character_window.summary', {
      name: options.characterName,
      className: branch ? t('ui.branch.of_class', { className, name: t(branch) }) : className,
      level: viewer.level ?? 1,
    });
    bag.resize(Math.max(model.bagSlots, catalog?.bagSlots ?? 0));
    for (const view of allSlots()) {
      const entry = model.at(view.key);
      const item = itemOf(entry);
      writeSlot(view, {
        t,
        catalog,
        entry,
        item,
        selected: entry !== undefined && entry.instanceId === selected,
        // What is worn already is never marked.
        reason: item && !view.equip ? unusableReason(item, viewer) : null,
        buckle: buckleAt(view.equip),
      });
    }
    drawBuckles();
    drawStep();
    setRoving(equipment.slots, rovingEquip);
    setRoving(bag.slots, rovingBag);
    bag.renderHeader(model);
    const entry = selectedEntry();
    const item = itemOf(entry);
    if (!entry || !item) selected = null;
    const pressed = document.activeElement;
    const hadFocus = bag.element.querySelector('.cw-bag__buttons')?.contains(pressed) === true;
    bag.renderActions(
      entry && item
        ? {
            entry,
            item,
            equipped: equipNameOf(entry.slot) !== null,
            barEntry: barEntryOf(entry),
            reason: shortReason(item, unusableReason(item, viewer)),
          }
        : null,
      { busy, dead },
    );
    // The pressed button is gone (equipped now, last potion drunk): stay in the window.
    if (hadFocus && pressed instanceof HTMLElement && pressed.hidden) {
      (entry ? slotOf(entry.slot)?.element : slotOf(rovingBag)?.element)?.focus();
    }
    panel.classList.toggle('character-window--busy', busy);
    panel.classList.toggle('character-window--dead', dead);
    const tried = triedOn();
    equipment.showTryOn(tried && t(tried.nameKey));
    const [set = null] = wornGearSets(triedGear());
    const [worn = null] = wornGearSets(wornGear());
    equipment.showSet(set, tried !== null && set?.worn !== worn?.worn);
    equipment.setHeadHidden(options.settings.get().interface.hideHead);
    equipment.refreshFigure();
    showPointed();
    syncCooldown();
    if (busyTimer) clearTimeout(busyTimer);
    busyTimer = busy ? setTimeout(refresh, BUSY_TIMEOUT_MS + 50) : null;
  }

  function syncCooldown(): void {
    const timer = state.open ? options.cooldown() : null;
    bag.setCooldown(timer ? timerFraction(timer) : 0);
    if (timer && cooldownTimer === null) {
      cooldownTimer = setInterval(syncCooldown, COOLDOWN_REFRESH_MS);
    } else if (!timer && cooldownTimer !== null) {
      clearInterval(cooldownTimer);
      cooldownTimer = null;
    }
  }

  // --- focus and keys --------------------------------------------------------------------------------------

  const sectionElement = (section: CharacterWindowSection) =>
    section === 'bag' ? bag.element : equipment.element;

  /** Takes the focus from a control the mouse pressed, so Space and Enter stay with the world. */
  function dropPointerFocus(): void {
    const active = document.activeElement;
    if (active instanceof HTMLElement && panel.contains(active)) active.blur();
  }
  panel.addEventListener('pointerdown', () => {
    window.addEventListener('pointerup', dropPointerFocus, { once: true, capture: true });
  });
  panel.addEventListener('contextmenu', (event) => event.preventDefault());

  panel.addEventListener('focusin', (event) => {
    const key = event.target instanceof HTMLElement ? event.target.dataset.slot : undefined;
    if (key === undefined) return;
    if (bagIndexOf(key) === null) {
      rovingEquip = key;
      setRoving(equipment.slots, key);
    } else {
      rovingBag = key;
      setRoving(bag.slots, key);
    }
  });

  panel.addEventListener('keydown', (event) => {
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (!target || event.ctrlKey || event.altKey || event.metaKey) return;
    if (target === equipment.element || target === bag.element) {
      // The section itself: every key belongs to the world, only Shift+Tab steps inside.
      if (event.key !== 'Tab' || !event.shiftKey) return;
      event.preventDefault();
      event.stopPropagation();
      slotOf(target === bag.element ? rovingBag : rovingEquip)?.element.focus();
      return;
    }
    if (!isWindowKey(event.key)) return;
    event.stopPropagation();
    const key = target.dataset.slot;
    if (key === undefined) return;
    if (event.key === 'Delete') {
      event.preventDefault();
      const entry = event.repeat ? undefined : model.at(key);
      if (entry) perform('destroy', entry);
      return;
    }
    const index = bagIndexOf(key);
    let next: string | null = null;
    if (index !== null) {
      const moved = gridMove(event.key, index, bag.slots.length, BAG_COLUMNS);
      if (moved !== null) next = bagSlotKey(moved);
    } else {
      const moved = equipMove(event.key, equipNameOf(key) as EquipSlotName);
      if (moved !== null) next = equipSlotKey(moved);
    }
    if (next === null) return;
    event.preventDefault();
    slotOf(next)?.element.focus();
  });

  function askSection(section: CharacterWindowSection): void {
    const target = sectionElement(section);
    target.focus({ preventScroll: false });
    for (const node of [equipment.element, bag.element]) {
      node.classList.remove('character-window__section--asked');
    }
    // Restarts the glow when the key is pressed again quickly.
    void target.offsetWidth;
    target.classList.add('character-window__section--asked');
    if (glowTimer) clearTimeout(glowTimer);
    glowTimer = setTimeout(
      () => target.classList.remove('character-window__section--asked'),
      SECTION_GLOW_MS,
    );
  }

  // --- open and close ---------------------------------------------------------------------------------------

  function apply(next: CharacterWindowState, ask: boolean): boolean {
    const was = state.open;
    state = next;
    if (!next.open) {
      if (was) hide();
      return false;
    }
    if (!was) {
      const active = document.activeElement;
      opener = active instanceof HTMLElement && active !== document.body ? active : null;
      panel.hidden = false;
      statsView.render(stats, progress);
      refresh();
      equipment.setActive(true);
      options.sounds?.open();
    }
    if (ask) askSection(next.section);
    return !was;
  }

  function hide(): void {
    if (dragged) options.drag.cancel();
    const focused = panel.contains(document.activeElement);
    panel.hidden = true;
    pointed = null;
    selected = null;
    setSign = null;
    equipment.setActive(false);
    showPointed();
    syncCooldown();
    if (busyTimer) clearTimeout(busyTimer);
    busyTimer = null;
    if (focused) {
      if (opener?.isConnected) opener.focus();
      else (document.activeElement as HTMLElement | null)?.blur();
    }
    opener = null;
    options.sounds?.close();
  }

  const unsubscribe = model.subscribe(refresh);
  const unsubscribeStep = onOwnStep(drawStep);
  let headHidden = options.settings.get().interface.hideHead;
  const unsubscribeSettings = options.settings.subscribe((next) => {
    if (next.interface.hideHead === headHidden) return;
    headHidden = next.interface.hideHead;
    refresh();
  });

  return {
    element,
    get isOpen() {
      return state.open;
    },
    rect: () => (state.open ? panel.getBoundingClientRect() : null),
    get height() {
      return state.open ? panel.offsetHeight : 0;
    },
    get left() {
      return state.open ? leftInHud(panel) : null;
    },
    toggle: (section) => apply(toggleSection(state, section), true),
    toggleWindow: () => apply(toggleWindow(state), true),
    close() {
      if (state.open) apply({ open: false, section: state.section }, false);
    },
    setStats(next) {
      stats = next;
      if (!state.open) return;
      statsView.render(stats, progress);
      showPointed();
    },
    setProgress(next) {
      progress = next;
      if (!state.open) return;
      statsView.render(stats, progress);
      refresh();
    },
    setDead(next) {
      if (dead === next) return;
      dead = next;
      if (dead) this.close();
      else refresh();
    },
    refresh,
    resetFigure: () => equipment.resetFigure(),
    destroy() {
      unsubscribe();
      unsubscribeStep();
      unsubscribeSettings();
      this.close();
      if (busyTimer) clearTimeout(busyTimer);
      if (glowTimer) clearTimeout(glowTimer);
      if (cooldownTimer) clearInterval(cooldownTimer);
      cooldownTimer = null;
      window.removeEventListener('pointerup', dropPointerFocus, { capture: true });
      bag.destroy();
      equipment.destroy();
    },
  };
}
