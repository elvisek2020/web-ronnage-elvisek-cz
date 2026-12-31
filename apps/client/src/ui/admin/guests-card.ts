/**
 * G1 (docs/modules/client-admin.md, ADR 0098): the card „Hosté“ on top of the tab „Hráči“: how many play without an account and the switch that
 * lets them in. It shows what the server said last (`gm_guests`); until then, and with a server that does not know guests, it is not there.
 */
import type { GmCommandPayload, GmGuestsMessage } from '@ronnage/protocol';
import type { Translate } from '../../i18n/translator';
import { el } from '../dom';
import { adminSwitch, muted } from './admin-dom';

export interface GuestsCard {
  readonly element: HTMLElement;
  render(guests: GmGuestsMessage | null): void;
}

export function createGuestsCard(
  t: Translate,
  command: (payload: GmCommandPayload) => void,
): GuestsCard {
  let shown: GmGuestsMessage | null = null;
  const count = el('p', { className: 'admin__muted', attrs: { 'data-testid': 'admin-guests' } });
  const off = muted(t('ui.admin.guests.off'));
  // The switch waits for no answer: a second press asks for the same thing.
  const open = adminSwitch(
    t('ui.admin.guests.switch'),
    t('ui.admin.guests.hint'),
    'admin-guests-open',
    () => {
      if (shown) command({ cmd: 'guests', open: !shown.open });
    },
  );
  // A low window has no room for the hint under the switch (accounts-tab.css).
  open.element.setAttribute('title', t('ui.admin.guests.hint'));
  const element = el(
    'section',
    { className: 'admin__card' },
    el(
      'div',
      { className: 'admin__card-head' },
      el('h3', { className: 'admin__card-title', text: t('ui.admin.guests.title') }),
      count,
    ),
    off,
    open.element,
  );
  element.hidden = true;
  return {
    element,
    render(guests) {
      shown = guests;
      element.hidden = guests === null;
      if (!guests) return;
      const { open: isOpen, ...counts } = guests;
      const none = counts.max === 0;
      off.hidden = !none;
      count.hidden = open.element.hidden = none;
      count.textContent = t('ui.admin.guests.count', counts);
      open.set(isOpen, false);
    },
  };
}
