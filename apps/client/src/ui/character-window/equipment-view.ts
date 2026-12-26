/**
 * M4.14 (docs/milestones/M4.14.md §6.2–§6.5): the middle of the character window – the live figure
 * between the equipment places. The whole column is one drop target: an item from the bag dropped
 * anywhere on it goes to its own place. The figure is `createCharacterPreview` (an own small WebGL
 * context): created in the frame after the first opening, parked while the window is closed,
 * recreated when the graphics quality changes the kind of figure, freed with the window.
 */
import type { EquipSlotName } from '@ronnage/protocol';
import type { Translate } from '../../i18n/translator';
import { equipSlotKey } from '../../inventory/inventory-model';
import { gearSetText, type GearSetView } from '../../inventory/tooltip-model';
import type { CharacterPreview, CharacterPreviewSubject } from '../../render/character-preview';
import { el } from '../dom';
import type { DragLayer } from '../drag';
import { icon } from '../icons';
import { EQUIP_LEFT, EQUIP_RIGHT, type FigureDrop } from './character-window-model';
import { createSlotView, type SlotHooks, type SlotView } from './slot-view';
import { CHARACTER_WINDOW_TEST_IDS } from './types';

/**
 * Creates the preview inside `container`; null = no WebGL (the text is shown instead). `onContext`
 * says that the context was lost (false: the text stands in meanwhile) or came back (true).
 */
export type CreateFigure = (
  container: HTMLElement,
  onContext: (available: boolean) => void,
) => CharacterPreview | null;

export interface EquipmentViewOptions {
  t: Translate;
  hooks: SlotHooks;
  drag: DragLayer;
  createFigure: CreateFigure;
  /** What the figure looks like now. */
  subject: () => CharacterPreviewSubject | null;
  /** M6.5: the eye at the head place was pressed (`interface.hideHead`); absent = there is no eye. */
  toggleHead?: () => void;
  /** R2.4: the sign of the worn set is pointed at or focused (its element), or no longer (null). */
  pointSet: (sign: HTMLElement | null) => void;
  /** R2.4: the sign was pressed: a finger points at nothing. */
  pressSet: (sign: HTMLElement) => void;
  /** The dragged item over the figure: what a drop would do (null = not a target). */
  drop: () => FigureDrop | null;
  /** The item was dropped onto the figure column. */
  dropped: () => void;
}

export interface EquipmentView {
  readonly element: HTMLElement;
  readonly slots: readonly SlotView[];
  /** The window opened or closed: starts or parks the figure. */
  setActive(active: boolean): void;
  /** The look or the worn weapon may have changed. */
  refreshFigure(): void;
  /** The graphics quality changed: the figure is built anew (at once when shown). */
  resetFigure(): void;
  /** M6.5: others and the own figure see the helmet or hood, or do not. */
  setHeadHidden(hidden: boolean): void;
  /** M6.5: name of the piece the figure only tries on, null = it wears its own things. */
  showTryOn(name: string | null): void;
  /** R2.4: the set the character wears pieces of (null = none); `tried` = the count is that of a piece only tried on. */
  showSet(view: GearSetView | null, tried: boolean): void;
  /** A drag started (what a drop here would do) or ended (null). */
  showDrop(drop: FigureDrop | null): void;
  destroy(): void;
}

export function createEquipmentView(options: EquipmentViewOptions): EquipmentView {
  const { t, hooks } = options;
  const slots: SlotView[] = [];
  const column = (names: readonly EquipSlotName[], className: string) => {
    const views = names.map((name) =>
      createSlotView(equipSlotKey(name), name, hooks, options.drag),
    );
    slots.push(...views);
    return el('div', { className }, ...views.map((view) => view.element));
  };
  const canvasHost = el('div', { className: 'cw-figure__canvas' });
  const unavailable = el('p', {
    className: 'cw-figure__unavailable',
    text: t('ui.character_window.figure_unavailable'),
  });
  unavailable.hidden = true;
  // M6.5: beside the head place, the first thing somebody who misses their hair looks at.
  const headButton = el('button', {
    className: 'cw-figure__head',
    attrs: {
      type: 'button',
      title: t('ui.armour.hide_head_hint'),
      'aria-label': t('ui.armour.hide_head'),
      'aria-pressed': 'false',
      'data-testid': CHARACTER_WINDOW_TEST_IDS.hideHead,
    },
  });
  headButton.addEventListener('click', () => options.toggleHead?.());
  const tryOn = el('p', { className: 'cw-figure__try-on', attrs: { role: 'status' } });
  tryOn.hidden = true;
  const dropText = el('p', { className: 'cw-figure__drop-text' });
  const dropHint = el('div', { className: 'cw-figure__drop' }, dropText);
  dropHint.hidden = true;
  const stage = el(
    'div',
    {
      className: 'cw-figure__stage',
      attrs: { title: t('ui.character_window.figure_hint') },
    },
    canvasHost,
    unavailable,
    tryOn,
    dropHint,
    options.toggleHead ? headButton : null,
  );
  const left = column(EQUIP_LEFT, 'cw-figure__slots');
  const right = column(EQUIP_RIGHT, 'cw-figure__slots cw-figure__slots--right');
  // R2.4: nothing is worn across from the head, so the set stands there: how many pieces, lit when all bonuses count.
  const setCount = el('span', { className: 'cw-set__count' });
  const setPips = el('span', { className: 'cw-set__pips', attrs: { 'aria-hidden': 'true' } });
  const setSign = el(
    'button',
    {
      className: 'cw-set',
      attrs: { type: 'button', 'data-testid': CHARACTER_WINDOW_TEST_IDS.gearSet },
    },
    icon('gear_set'),
    setCount,
    setPips,
  );
  setSign.hidden = true;
  // A press takes the focus away again (the window gives it to no control), the mouse is still there.
  let under = false;
  const pointAt = (over: boolean) => {
    under = over;
    options.pointSet(over ? setSign : null);
  };
  setSign.addEventListener('pointerenter', () => pointAt(true));
  setSign.addEventListener('pointerleave', () => pointAt(false));
  setSign.addEventListener('focus', () => options.pointSet(setSign));
  setSign.addEventListener('blur', () => options.pointSet(under ? setSign : null));
  setSign.addEventListener('click', () => options.pressSet(setSign));
  right.prepend(el('div', { className: 'cw-figure__set' }, setSign));
  const element = el(
    'section',
    {
      className: 'character-window__figure',
      attrs: {
        'aria-label': t('ui.inventory.equipment'),
        'data-testid': CHARACTER_WINDOW_TEST_IDS.figure,
        tabindex: '-1',
      },
    },
    left,
    stage,
    right,
  );

  // --- drop target: the whole column, its places included -----------------------------------------
  options.drag.target(element, {
    accepts: () => options.drop() !== null,
    over: (on) => element.classList.toggle('character-window__figure--over', on),
    drop: () => options.dropped(),
  });

  // --- figure life cycle --------------------------------------------------------------------------
  let preview: CharacterPreview | null = null;
  /** No WebGL: do not try again on every opening. */
  let failed = false;
  let active = false;
  let frame: number | null = null;
  const cancelFrame = () => {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
  };
  const ensureFigure = () => {
    if (!active || preview || failed || frame !== null) return;
    // The window is painted first, the context (shader compilation, uploads) comes after it.
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        frame = null;
        if (!active || preview) return;
        preview = options.createFigure(canvasHost, (available) => {
          unavailable.hidden = available;
        });
        failed = preview === null;
        unavailable.hidden = !failed;
        preview?.show(options.subject());
      });
    });
  };
  const freeFigure = () => {
    cancelFrame();
    preview?.dispose();
    preview = null;
    failed = false;
    unavailable.hidden = true;
  };

  return {
    element,
    slots,
    setActive(next) {
      active = next;
      if (!next) cancelFrame();
      preview?.setActive(next);
      ensureFigure();
    },
    refreshFigure() {
      if (active) preview?.show(options.subject());
    },
    resetFigure() {
      freeFigure();
      ensureFigure();
    },
    setHeadHidden(hidden) {
      headButton.setAttribute('aria-pressed', String(hidden));
      headButton.replaceChildren(icon(hidden ? 'eye_off' : 'eye'));
    },
    showTryOn(name) {
      tryOn.hidden = name === null;
      tryOn.textContent = name === null ? '' : t('ui.armour.try_on', { name });
    },
    showSet(view, tried) {
      setSign.hidden = view === null;
      if (!view) return;
      setSign.setAttribute('aria-label', gearSetText(view, t));
      setSign.classList.toggle(
        'cw-set--full',
        view.lines.every(({ active }) => active),
      );
      setSign.classList.toggle('cw-set--tried', tried);
      setCount.textContent = `${view.worn}/${view.of}`;
      setPips.replaceChildren(
        ...Array.from({ length: view.of }, (_, i) =>
          el('i', { className: i < view.worn ? 'is-on' : '' }),
        ),
      );
    },
    showDrop(drop) {
      dropHint.hidden = drop === null;
      dropHint.classList.toggle('cw-figure__drop--refused', drop?.kind === 'refused');
      dropText.textContent = !drop
        ? ''
        : drop.kind === 'equip'
          ? t('ui.character_window.drop_here')
          : t(drop.reason.i18nKey, drop.reason.params);
      for (const view of slots) {
        view.element.classList.toggle(
          'inv-slot--target',
          drop?.kind === 'equip' && view.equip === drop.slot,
        );
      }
      if (!drop) element.classList.remove('character-window__figure--over');
    },
    destroy() {
      active = false;
      freeFigure();
    },
  };
}
