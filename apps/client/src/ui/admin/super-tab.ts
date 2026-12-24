/**
 * M4.15 (docs/milestones/M4.15.md §6.2): the tab „Super režim“ of „Správa hry“: three switches of the
 * OWN character, „Vypnout vše“ and the state line. A switch shows what the server last said
 * (`super_state`); while a command is on its way it is locked (`aria-disabled`, so the keyboard
 * focus stays on it).
 */
import type { SuperStateMessage } from '@ronnage/protocol';
import {
  SUPER_SWITCHES,
  SUPER_SWITCH_NAMES,
  activeSuperSwitches,
  superModeCommand,
  type SuperModeCommand,
  type SuperSwitch,
} from '../../admin/super-mode';
import type { Translate } from '../../i18n/translator';
import { el } from '../dom';
import { adminButton, adminSwitch, muted } from './admin-dom';

export interface SuperTabOptions {
  t: Translate;
  /** `AdminCatalog.superSpeedFactor` (text only; the server decides), null = unknown. */
  speedFactor: number | null;
  command: (payload: SuperModeCommand) => void;
  /** M4.18: „Zobrazit polohu“, a setting of this device. */
  location?: { get(): boolean; set(on: boolean): void };
}

export interface SuperTab {
  readonly element: HTMLElement;
  render(state: SuperStateMessage, busy: boolean): void;
}

export function createSuperTab(options: SuperTabOptions): SuperTab {
  const { t } = options;
  let shown: SuperStateMessage | null = null;
  let locked = false;

  const switches = new Map<SuperSwitch, ReturnType<typeof adminSwitch>>();
  for (const id of SUPER_SWITCHES) {
    const name = SUPER_SWITCH_NAMES[id];
    switches.set(
      id,
      adminSwitch(
        id === 'speed'
          ? t('ui.admin.super.speed', { factor: options.speedFactor ?? 1 })
          : t(`ui.admin.super.${name}`),
        t(`ui.admin.super.${name}_hint`),
        `admin-super-${name}`,
        () => {
          if (shown && !locked) options.command(superModeCommand(id, null, shown));
        },
      ),
    );
  }

  const state = el('p', {
    className: 'admin__state',
    attrs: { 'data-testid': 'admin-super-state' },
  });
  const allOff = adminButton(t('ui.admin.super.all_off'), () => {
    if (shown && !locked) options.command(superModeCommand('all', false, shown));
  });
  allOff.setAttribute('data-testid', 'admin-super-off');

  const { location } = options;
  const place =
    location &&
    adminSwitch(
      t('ui.location.setting'),
      t('ui.location.setting_hint'),
      'admin-show-location',
      () => {
        location.set(!location.get());
        place?.set(location.get(), false);
      },
    );

  return {
    element: el(
      'div',
      { className: 'admin__tab-panel admin-super' },
      place ? el('div', { className: 'admin-super__switches' }, place.element) : null,
      muted(t('ui.admin.super.intro')),
      el('div', { className: 'admin__group-head' }, state, allOff),
      el(
        'div',
        { className: 'admin-super__switches' },
        ...[...switches.values()].map((entry) => entry.element),
      ),
    ),
    render(next, busy) {
      shown = next;
      locked = busy;
      const active = activeSuperSwitches(next).length > 0;
      for (const [id, entry] of switches) entry.set(next[id], busy);
      if (location) place?.set(location.get(), false);
      state.textContent = t(active ? 'ui.admin.super.active' : 'ui.admin.super.inactive');
      state.classList.toggle('admin-super__state--on', active);
      allOff.disabled = !active || busy;
    },
  };
}
