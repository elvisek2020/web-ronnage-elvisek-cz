/**
 * M4.15 (docs/milestones/M4.15.md §4, H8): building blocks of the bigger settings window. A tab is a
 * stack of cards (Grafika, Zvuk) or two columns of them (`settingsColumns`, side by side from
 * 1000 px panel width, settings-tabs.css); a card is a small titled box. `createKeyOverview` lists the keys of one
 * section of the key registry read-only (Kamera, Rozhraní) with a button to the key table.
 */
import type { Translate } from '../../i18n/translator';
import { keyText } from '../../input/keymap';
import type { ClientSettings } from '../../settings/settings-schema';
import { button, el } from '../dom';
import { keyOverviewModel, type KeyOverviewSection } from './settings-model';

/** A titled box. */
export function settingsCard(title: string, children: readonly Node[]): HTMLElement {
  return el(
    'section',
    { className: 'settings__card' },
    el('h4', { className: 'settings__card-title', text: title }),
    ...children,
  );
}

/** `left` | `right`: two columns when there is room, else one below the other. */
export function settingsColumns(
  left: readonly HTMLElement[],
  right: readonly HTMLElement[],
  layout: 'even' | 'wide-side',
): HTMLElement {
  return el(
    'div',
    { className: `settings__cols settings__cols--${layout}` },
    el('div', { className: 'settings__col' }, ...left),
    el('div', { className: 'settings__col' }, ...right),
  );
}

/** Edges of a scrolling box that hide more content: `''`, `'up'`, `'down'` or `'up down'`. */
export function scrollEdges(scrollTop: number, scrollHeight: number, clientHeight: number): string {
  const below = scrollHeight - clientHeight - scrollTop;
  return [scrollTop > 1 ? 'up' : '', below > 1 ? 'down' : ''].filter(Boolean).join(' ');
}

export interface KeyOverview {
  readonly element: HTMLElement;
  render(settings: ClientSettings): void;
}

export function createKeyOverview(
  t: Translate,
  section: KeyOverviewSection,
  changeKeys: () => void,
): KeyOverview {
  const list = el('dl', { className: 'settings__keys' });
  let shown = '';
  return {
    element: settingsCard(t('ui.settings_panel.keys'), [
      list,
      button(
        t('ui.settings_panel.change_keys'),
        changeKeys,
        'button button--small button--ghost settings__change-keys',
      ),
    ]),
    render(settings) {
      const rows = keyOverviewModel(settings, section).map((row) => ({
        label: t(row.labelKey),
        keys: row.keysKey === null ? row.codes.map((code) => keyText(code, t)) : [t(row.keysKey)],
        text: row.keysKey !== null && !row.cap,
      }));
      const next = JSON.stringify(rows);
      if (next === shown) return;
      shown = next;
      list.replaceChildren(
        ...rows.map((row) =>
          el(
            'div',
            { className: 'settings__key-row' },
            el('dt', { className: 'settings__key-label', text: row.label }),
            el(
              'dd',
              { className: 'settings__key-codes' },
              ...(row.text
                ? [el('span', { text: row.keys[0] ?? '' })]
                : row.keys.length === 0
                  ? [el('span', { text: t('ui.keybind.unbound') })]
                  : row.keys.map((key) => el('kbd', { className: 'kbd', text: key }))),
            ),
          ),
        ),
      );
    },
  };
}
