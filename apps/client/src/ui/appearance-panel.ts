/**
 * Appearance picker of the character creation form (M4.3 §7.9): one radio group per slot of
 * `meta.appearance` (tints as colour swatches, body and parts as labelled chips), "Náhodně" and
 * "Výchozí vzhled". M4.14: the slot name left and, for swatches, the name of the chosen tint right on
 * one line (a chip says its own name), the rows in three divided groups that scroll when the panel is short, the two buttons always under them. Native radio buttons give the keyboard behaviour (Tab into a group, arrows
 * between options); the logic lives in `appearance-model.ts`. No inline styles: swatch colours
 * are set through the CSSOM (allowed by the CSP).
 */
import type { MetaResponse } from '@ronnage/protocol';
import type { Appearance } from '@ronnage/shared';
import type { Translate } from '../i18n/translator';
import { safeColor } from '../util/color';
import {
  appearanceGroups,
  appearanceRows,
  bodyOf,
  completeSelection,
  chipColumns,
  defaultSelection,
  randomSelection,
  selectOption,
  type AppearanceSlotRow,
} from './appearance-model';
import { button, el } from './dom';
import { isOlder } from './lobby/people';

/** The appearance slot whose colour goes on the cloth of the simple clothes. */
const DYE_SLOT = 'outfit_color';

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
  /** What the player picked (or got at random): it stays when the body changes and when it changes back. */
  let picked: Appearance = {};

  const rowsBox = el('div', { className: 'appearance__rows' });
  const randomButton = button(t('ui.appearance.random'), () => {
    // Never two older people in a row: it would look as if there were no others.
    let next = randomSelection(meta, classId);
    for (let again = 0; again < 5 && isOlder(picked) && isOlder(next); again += 1)
      next = randomSelection(meta, classId);
    picked = next;
    update(picked);
  });
  const resetButton = button(t('ui.appearance.reset'), () => {
    picked = {};
    update(defaultSelection(meta, classId));
  });
  randomButton.className = 'button appearance__tool';
  resetButton.className = 'button appearance__tool';
  const element = el(
    'div',
    { className: 'appearance' },
    rowsBox,
    el('div', { className: 'appearance__tools' }, randomButton, resetButton),
  );

  /** Radio inputs and the "selected value" label (swatch rows), for syncing without a rebuild. */
  let controls = new Map<string, { radios: HTMLInputElement[]; value: HTMLElement | null }>();

  function renderRows(): void {
    controls = new Map();
    const rows = appearanceRows(meta, classId, selection);
    rowsBox.replaceChildren(
      ...appearanceGroups(rows).map((group) =>
        el('div', { className: 'appearance__group' }, ...group.map(renderRow)),
      ),
    );
  }

  function renderRow(row: AppearanceSlotRow): HTMLElement {
    const slotName = t(row.nameKey);
    const value = row.swatches
      ? el('span', { className: 'appearance__value', attrs: { 'aria-hidden': 'true' } })
      : null;
    const columns = chipColumns(row.options.length);
    const radios: HTMLInputElement[] = [];
    const labelId = `${id}-${row.id}-label`;
    const optionsBox = el('div', {
      className: row.swatches
        ? 'appearance__options appearance__options--swatches'
        : `appearance__options appearance__options--chips-${columns}`,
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
        if (!radio.checked) return;
        picked = { ...picked, [row.id]: option.id };
        // Another body comes with a first look of its own; what the player chose stays chosen.
        update(
          row.kind === 'body'
            ? completeSelection(meta, classId, {
                ...defaultSelection(meta, classId, option.id),
                ...picked,
              })
            : selectOption(meta, classId, selection, row.id, option.id),
        );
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
    // M6.5: armour has colours of its own, so nobody is promised a green knight.
    const hint =
      row.id === DYE_SLOT
        ? el('p', {
            className: 'appearance__hint',
            text: t('ui.armour.dye_hint'),
            attrs: { id: `${id}-${row.id}-hint` },
          })
        : null;
    return el(
      'div',
      {
        // Two chips fit beside the slot name on a low screen (lobby.css).
        className:
          !row.swatches && columns === 2
            ? 'appearance__slot appearance__slot--pair'
            : 'appearance__slot',
        attrs: {
          role: 'radiogroup',
          'aria-labelledby': labelId,
          ...(hint ? { 'aria-describedby': hint.id } : {}),
        },
      },
      el(
        'div',
        { className: 'appearance__slot-label' },
        el('span', {
          className: 'appearance__slot-name',
          text: slotName,
          attrs: { id: labelId },
        }),
        value,
      ),
      optionsBox,
      hint,
    );
  }

  /** The selected option's name beside the slot label (swatches have no visible text). */
  function syncValue(slotId: string): void {
    const value = controls.get(slotId)?.value;
    if (!value) return;
    const row = meta.appearance.slots.find((slot) => slot.id === slotId);
    const option = row?.options.find((candidate) => candidate.id === selection[slotId]);
    value.textContent = option ? t(option.nameKey) : '';
  }

  function syncRadios(): void {
    for (const [slotId, control] of controls) {
      for (const radio of control.radios) radio.checked = radio.value === selection[slotId];
      syncValue(slotId);
    }
  }

  function update(next: Appearance): void {
    const otherBody = bodyOf(meta, next) !== bodyOf(meta, selection);
    selection = next;
    if (otherBody) {
      // Another body has other rows; the radio in hand keeps the focus.
      const active = document.activeElement;
      const held = active instanceof HTMLInputElement && rowsBox.contains(active) ? active : null;
      renderRows();
      if (held) {
        controls
          .get(held.name.slice(id.length + 1))
          ?.radios.find(({ value }) => value === held.value)
          ?.focus();
      }
    } else syncRadios();
    options.onChange({ ...selection });
  }

  renderRows();

  return {
    element,
    selection: () => ({ ...selection }),
    setClass(next) {
      if (next === classId) return;
      classId = next;
      picked = {};
      selection = defaultSelection(meta, classId);
      renderRows();
      options.onChange({ ...selection });
    },
  };
}
