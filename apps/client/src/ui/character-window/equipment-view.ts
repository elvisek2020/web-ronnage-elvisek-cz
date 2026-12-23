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
import type { CharacterPreview, CharacterPreviewSubject } from '../../render/character-preview';
import { el } from '../dom';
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
  createFigure: CreateFigure;
  /** What the figure looks like now. */
  subject: () => CharacterPreviewSubject | null;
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
  /** A drag started (what a drop here would do) or ended (null). */
  showDrop(drop: FigureDrop | null): void;
  destroy(): void;
}

export function createEquipmentView(options: EquipmentViewOptions): EquipmentView {
  const { t, hooks } = options;
  const slots: SlotView[] = [];
  const column = (names: readonly EquipSlotName[], className: string) => {
    const views = names.map((name) => createSlotView(equipSlotKey(name), name, hooks));
    slots.push(...views);
    return el('div', { className }, ...views.map((view) => view.element));
  };
  const canvasHost = el('div', { className: 'cw-figure__canvas' });
  const unavailable = el('p', {
    className: 'cw-figure__unavailable',
    text: t('ui.character_window.figure_unavailable'),
  });
  unavailable.hidden = true;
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
    dropHint,
  );
  const left = column(EQUIP_LEFT, 'cw-figure__slots');
  const right = column(EQUIP_RIGHT, 'cw-figure__slots cw-figure__slots--right');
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

  // --- drop target: the whole column (events of the places and the canvas bubble here) ----------
  element.addEventListener('dragover', (event) => {
    const drop = options.drop();
    if (!drop) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    element.classList.add('character-window__figure--over');
  });
  element.addEventListener('dragleave', (event) => {
    if (event.relatedTarget instanceof Node && element.contains(event.relatedTarget)) return;
    element.classList.remove('character-window__figure--over');
  });
  element.addEventListener('drop', (event) => {
    element.classList.remove('character-window__figure--over');
    if (!options.drop()) return;
    event.preventDefault();
    options.dropped();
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
