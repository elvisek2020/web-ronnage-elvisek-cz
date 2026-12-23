/**
 * M4.15 (docs/milestones/M4.15.md §6.2): the violet-gold pill „SUPER“ in the top-left row of the HUD
 * (`WorldHud.mountTopRow`, after the sound button), shown only while a switch of the staff test mode
 * is on: one small icon per switch, the names in the tooltip and label. A click opens the tab „Super
 * režim“ of „Správa hry“. The state is the server's (`super_state`); a new room hides it until then.
 */
import type { SuperStateMessage } from '@ronnage/protocol';
import { SUPER_SWITCH_NAMES, activeSuperSwitches, type SuperSwitch } from '../admin/super-mode';
import type { Translate } from '../i18n/translator';
import { el } from './dom';
import { icon, skillIcon } from './icons';
import './styles/super-badge.css';

export interface SuperBadge {
  readonly element: HTMLElement;
  update(state: SuperStateMessage): void;
}

function switchIcon(id: SuperSwitch): Element {
  switch (id) {
    case 'speed':
      return skillIcon('spark');
    case 'health':
      return icon('heart');
    case 'oneHit':
      return icon('sword');
  }
}

/** `Super režim: rychlost, jedna rána`. */
export function superBadgeLabel(t: Translate, state: SuperStateMessage): string {
  const list = activeSuperSwitches(state)
    .map((id) => t(`ui.super_badge.${SUPER_SWITCH_NAMES[id]}`))
    .join(', ');
  return t('ui.super_badge.label', { list });
}

export function createSuperBadge(t: Translate, open: () => void): SuperBadge {
  const icons = el('span', { className: 'super-badge__icons' });
  const element = el(
    'button',
    {
      className: 'hud__panel super-badge',
      attrs: { type: 'button', 'data-testid': 'hud-super' },
    },
    el('span', { className: 'super-badge__title', text: t('ui.super_badge.title') }),
    icons,
  );
  element.hidden = true;
  element.addEventListener('click', (event) => {
    // After a mouse click the keys belong to the game again.
    if (event.detail > 0) element.blur();
    open();
  });
  return {
    element,
    update(state) {
      const active = activeSuperSwitches(state);
      element.hidden = active.length === 0;
      if (active.length === 0) return;
      const label = superBadgeLabel(t, state);
      element.setAttribute('aria-label', label);
      element.setAttribute('title', `${label}. ${t('ui.super_badge.hint')}`);
      icons.replaceChildren(...active.map(switchIcon));
    },
  };
}
