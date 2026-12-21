/**
 * Appearance picker of the character creation form (M4.3 §7.9): one radio group per slot of
 * `meta.appearance` (tints as colour swatches, body and parts as labelled chips), "Náhodně" and
 * "Výchozí vzhled". Native radio buttons give the keyboard behaviour (Tab into a group, arrows
 * between options); the logic lives in `appearance-model.ts`. No inline styles: swatch colours
 * are set through the CSSOM (allowed by the CSP).
 */
import type { MetaResponse } from '@ronnage/protocol';
import type { Appearance } from '@ronnage/shared';
import type { Translate } from '../i18n/translator';
import { safeColor } from '../util/color';
import {
  appearanceRows,
  defaultSelection,
  randomSelection,
  selectOption,
  type AppearanceSlotRow,
} from './appearance-model';
import { button, el } from './dom';

export interface AppearancePanelOptions {
  t: Translate;
  meta: Pick<MetaResponse, 'appearance' | 'classes'>;
  /** Class the picker starts with (its defaults are preselected). */
  classId: string;
  /** Every change of the selection (also after "Náhodně", "Výchozí vzhled" and a class change). */
  onChange: (selection: Appearance) => void;
}

export interface AppearancePanel {
  readonly element: HTMLElement;
  /** Current full selection (empty when the server offers no catalog). */
  selection(): Appearance;
  /** Switches the class: the options are filtered again and its defaults are selected. */
  setClass(classId: string): void;
}

let panelCounter = 0;

export function createAppearancePanel(options: AppearancePanelOptions): AppearancePanel {
  const { t, meta } = options;
  const id = `appearance-${++panelCounter}`;
  let classId = options.classId;
  let selection: Appearance = defaultSelection(meta, classId);

  const rowsBox = el('div', { className: 'appearance__rows' });
  const randomButton = button(t('ui.appearance.random'), () => {
    update(randomSelection(meta, classId));
  });
  const resetButton = button(t('ui.appearance.reset'), () => {
    update(defaultSelection(meta, classId));
  });
  randomButton.className = 'button button--small';
  resetButton.className = 'button button--small button--ghost';
  const element = el(
    'fieldset',
    { className: 'fieldset appearance' },
    el(
      'legend',
      { className: 'appearance__legend' },
      el('span', { className: 'field__label', text: t('ui.appearance.title') }),
    ),
    el('div', { className: 'appearance__tools' }, randomButton, resetButton),
    rowsBox,
  );
  element.hidden = meta.appearance.slots.length === 0;

  /** Radio inputs and the "selected value" label of each slot, for syncing without a rebuild. */
  let controls = new Map<string, { radios: HTMLInputElement[]; value: HTMLElement }>();

  function renderRows(): void {
    controls = new Map();
    const rows = appearanceRows(meta, classId, selection);
    rowsBox.replaceChildren(...rows.map(renderRow));
  }

  function renderRow(row: AppearanceSlotRow): HTMLElement {
    const slotName = t(row.nameKey);
    const value = el('span', { className: 'appearance__value', attrs: { 'aria-hidden': 'true' } });
    const radios: HTMLInputElement[] = [];
    const optionsBox = el('div', {
      className: `appearance__options appearance__options--${row.swatches ? 'swatches' : 'chips'}`,
    });
    for (const option of row.options) {
      const optionName = t(option.nameKey);
      const radio = el('input', {
        className: 'appearance__radio',
        attrs: {
          type: 'radio',
          name: `${id}-${row.id}`,
          value: option.id,
          'aria-label': t('ui.appearance.option_label', { slot: slotName, option: optionName }),
        },
      });
      radio.checked = option.selected;
      radio.addEventListener('change', () => {
        if (radio.checked) update(selectOption(meta, classId, selection, row.id, option.id));
      });
      radios.push(radio);
      let face: HTMLElement;
      if (option.color !== null) {
        face = el('span', { className: 'appearance__swatch', attrs: { 'aria-hidden': 'true' } });
        face.style.backgroundColor = safeColor(option.color);
      } else {
        face = el('span', {
          className: 'appearance__chip',
          text: optionName,
          attrs: { 'aria-hidden': 'true' },
        });
      }
      const label = el(
        'label',
        {
          className: `appearance__option appearance__option--${row.swatches ? 'swatch' : 'chip'}`,
          attrs: { title: optionName },
        },
        radio,
        face,
      );
      optionsBox.append(label);
    }
    controls.set(row.id, { radios, value });
    syncValue(row.id);
    return el(
      'fieldset',
      { className: 'appearance__slot' },
      el(
        'legend',
        { className: 'appearance__slot-label' },
        el('span', { className: 'appearance__slot-name', text: slotName }),
        value,
      ),
      optionsBox,
    );
  }

  /** The selected option's name beside the slot label (swatches have no visible text). */
  function syncValue(slotId: string): void {
    const control = controls.get(slotId);
    if (!control) return;
    const row = meta.appearance.slots.find((slot) => slot.id === slotId);
    const option = row?.options.find((candidate) => candidate.id === selection[slotId]);
    control.value.textContent = option ? t(option.nameKey) : '';
  }

  function syncRadios(): void {
    for (const [slotId, control] of controls) {
      for (const radio of control.radios) radio.checked = radio.value === selection[slotId];
      syncValue(slotId);
    }
  }

  function update(next: Appearance): void {
    selection = next;
    syncRadios();
    options.onChange({ ...selection });
  }

  renderRows();

  return {
    element,
    selection: () => ({ ...selection }),
    setClass(next) {
      if (next === classId) return;
      classId = next;
      selection = defaultSelection(meta, classId);
      renderRows();
      options.onChange({ ...selection });
    },
  };
}
