/**
 * "Ovládání" panel (M4.4 §3.7): a table of actions and their keys from `controls-model.ts`.
 * Shown in an overlay on the title screen and inside the game menu.
 */
import type { Translate } from '../i18n/translator';
import { controlsModel, keyCaps } from './controls-model';
import { button, el, type Screen } from './dom';

export interface ControlsPanelOptions {
  t: Translate;
  close: () => void;
}

export function createControlsPanel(options: ControlsPanelOptions): Screen {
  const { t } = options;
  const sections = controlsModel().map((section) => {
    const list = el('dl', { className: 'controls__list' });
    for (const row of section.rows) {
      const keys = el('dd', { className: 'controls__keys' });
      for (const cap of keyCaps(t(row.keysKey))) {
        keys.append(el('kbd', { className: 'kbd', text: cap }));
      }
      list.append(el('dt', { className: 'controls__action', text: t(row.actionKey) }), keys);
    }
    return el(
      'section',
      { className: 'controls__section' },
      el('h3', { className: 'shell-panel__heading', text: t(section.titleKey) }),
      list,
    );
  });
  const close = button(t('ui.controls.close'), options.close, 'button button--primary');
  close.setAttribute('data-autofocus', '');
  const element = el(
    'section',
    { className: 'shell-panel controls' },
    el('h2', { className: 'shell-panel__title', text: t('ui.controls.title') }),
    el('div', { className: 'controls__sections' }, ...sections),
    el('div', { className: 'shell-panel__actions' }, close),
  );
  return { element };
}
