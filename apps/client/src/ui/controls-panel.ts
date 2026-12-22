/**
 * "Ovládání" panel (M4.4 §3.7): a table of actions and their keys from `controls-model.ts`
 * (M4.5: generated from the key binding registry with the player's current keys).
 * Shown in an overlay on the title screen and inside the game menu.
 */
import type { Translate } from '../i18n/translator';
import { DEFAULT_SETTINGS } from '../settings/settings-schema';
import type { ClickAttackMode } from '../settings/settings-schema';
import type { KeyBindings, KeyLabel } from '../input/keymap';
import { CONTROLS_NOTE_KEY, controlsModel, keyCaps } from './controls-model';
import { button, el, type Screen } from './dom';

export interface ControlsPanelOptions {
  t: Translate;
  close: () => void;
  /** Current key bindings (settings v2); defaults when omitted. */
  bindings?: KeyBindings;
  /** M4.8: `controls.clickAttack` (text of the attack-click row); default `instant`. */
  clickAttack?: ClickAttackMode;
}

function labelText(t: Translate, label: KeyLabel): string {
  return 'text' in label ? label.text : t(label.i18nKey, label.params);
}

export function createControlsPanel(options: ControlsPanelOptions): Screen {
  const { t } = options;
  const bindings = options.bindings ?? DEFAULT_SETTINGS.controls.bindings;
  const clickAttack = options.clickAttack ?? DEFAULT_SETTINGS.controls.clickAttack;
  const sections = controlsModel(bindings, clickAttack).map((section) => {
    const list = el('dl', { className: 'controls__list' });
    for (const row of section.rows) {
      const keys = el('dd', { className: 'controls__keys' });
      const caps = row.fixedKeysKey
        ? keyCaps(t(row.fixedKeysKey))
        : row.keys.map((label) => labelText(t, label));
      for (const cap of caps) keys.append(el('kbd', { className: 'kbd', text: cap }));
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
    el('p', { className: 'controls__note', text: t(CONTROLS_NOTE_KEY) }),
    el('div', { className: 'shell-panel__actions' }, close),
  );
  return { element };
}
