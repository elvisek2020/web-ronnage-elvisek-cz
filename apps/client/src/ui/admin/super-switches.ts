/**
 * The staff test mode at hand (docs/modules/client-admin.md „Super režim“): three switches in the top-left row of the
 * HUD (`WorldHud.mountTopRow`, after the sound button), always there for gm and admin, for a player not even a gap. One
 * tap asks the server for that one ability; what is on comes only from `super_state`, like in the tab „Super režim“,
 * whose queue of commands they share.
 */
import type { SuperStateMessage } from '@ronnage/protocol';
import { SUPER_SWITCHES, SUPER_SWITCH_NAMES, type SuperSwitch } from '../../admin/super-mode';
import type { Translate } from '../../i18n/translator';
import { el } from '../dom';
import { icon, skillIcon } from '../icons';
import './super-switches.css';

export interface SuperSwitchesView {
  readonly isStaff: boolean;
  readonly state: SuperStateMessage;
  /** The server was asked for this one and has not answered yet. */
  readonly isAsked: (id: SuperSwitch) => boolean;
}

export interface SuperSwitches {
  readonly element: HTMLElement;
  render(view: SuperSwitchesView): void;
}

const ICONS: Readonly<Record<SuperSwitch, () => Element>> = {
  speed: () => skillIcon('spark'),
  health: () => icon('heart'),
  oneHit: () => icon('sword'),
};

export function createSuperSwitches(
  t: Translate,
  speedFactor: number | null,
  press: (id: SuperSwitch) => void,
): SuperSwitches {
  let view: SuperSwitchesView | null = null;
  const buttons = SUPER_SWITCHES.map((id) => {
    const name = SUPER_SWITCH_NAMES[id];
    const node = el(
      'button',
      {
        className: 'hud__panel super-switch',
        attrs: {
          type: 'button',
          'aria-label': t(`ui.super_badge.${name}`),
          'data-testid': `hud-super-${name}`,
        },
      },
      ICONS[id](),
    );
    node.addEventListener('click', (event) => {
      // After a mouse click the keys belong to the game again.
      if (event.detail > 0) node.blur();
      if (view?.isStaff && !view.isAsked(id)) press(id);
    });
    return { id, name, node };
  });
  const element = el(
    'div',
    {
      className: 'super-switches',
      attrs: { role: 'group', 'aria-label': t('ui.admin.super.tab'), 'data-testid': 'hud-super' },
    },
    ...buttons.map(({ node }) => node),
  );
  element.hidden = true;
  return {
    element,
    render(next) {
      view = next;
      element.hidden = !next.isStaff;
      for (const { id, name, node } of buttons) {
        const on = next.state[id];
        node.setAttribute('aria-pressed', String(on));
        node.setAttribute('aria-disabled', String(next.isAsked(id)));
        // What it does, then how it is: the other way round „vypnuto. Zásahy ti zdraví neuberou“ reads as the state.
        node.title = t('ui.super_badge.tip', {
          name: t(`ui.super_badge.${name}`),
          hint: t(`ui.admin.super.${name}_hint`, { factor: speedFactor ?? 1 }),
          state: on ? 'on' : 'off',
        });
      }
    },
  };
}
