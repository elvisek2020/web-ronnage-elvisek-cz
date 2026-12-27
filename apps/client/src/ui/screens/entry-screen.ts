/**
 * „Jak chceš hrát?“ (G1, docs/modules/client-guest.md): what stands behind „Hrát“ of somebody who is not signed in. The title screen with
 * another menu: the same place, the same large items, so nothing jumps. „Hrát jako host“ is the highlighted one and says what a guest is;
 * while the staff keeps the door closed a sentence stands there instead.
 */
import type { Translate } from '../../i18n/translator';
import { createLogo } from '../backdrop';
import { el, showError, type Screen } from '../dom';
import type { FormError } from '../forms';
import type { IconName } from '../icons';
import { menuItem } from '../menu-item';
import { bindMenuKeys } from '../overlay';

export interface EntryScreenOptions {
  t: Translate;
  /** Guests may start now (`meta.guests.open`). */
  open: boolean;
  /** Why the player is here, e.g. the key of a guest is gone. */
  notice?: FormError | null;
  guest: () => void;
  login: () => void;
  register: () => void;
  back: () => void;
}

export function createEntryScreen(options: EntryScreenOptions): Screen {
  const { t } = options;
  const item = (id: string, labelKey: string, icon: IconName, run: () => void, primary = false) => {
    const button = menuItem(t(labelKey), icon, run, primary);
    button.dataset.item = id;
    if (primary) button.setAttribute('data-autofocus', '');
    return button;
  };

  const buttons: HTMLButtonElement[] = [];
  if (options.open) {
    const guest = item('guest', 'ui.entry.guest', 'play', options.guest, true);
    guest.classList.add('entry__guest');
    // The sentence belongs to the button: the whole card is the place to press.
    guest
      .querySelector('.menu-item__label')
      ?.replaceChildren(
        el('span', { text: t('ui.entry.guest') }),
        el('span', { className: 'entry__note', text: t('ui.entry.guest_note') }),
      );
    buttons.push(guest);
  }
  buttons.push(
    item('login', 'ui.entry.login', 'person', options.login, !options.open),
    item('register', 'ui.entry.register', 'scroll', options.register),
    item('back', 'ui.lobby.back_to_title', 'back', options.back),
  );

  const menu = el(
    'nav',
    { className: 'title__menu', attrs: { 'aria-labelledby': 'entry-title' } },
    options.open ? null : el('p', { className: 'entry__closed', text: t('ui.entry.closed') }),
    ...buttons,
  );
  const unbindKeys = bindMenuKeys(menu, () => buttons);
  const notice = el('p', { className: 'title__notice', attrs: { role: 'status' } });
  showError(notice, t, options.notice ?? null);

  const element = el(
    'section',
    { className: 'screen screen--shell title entry' },
    el('header', { className: 'title__brand' }, createLogo(t, 'large')),
    el(
      'div',
      { className: 'title__main' },
      el('h1', {
        className: 'panel__title entry__title',
        text: t('ui.entry.title'),
        attrs: { id: 'entry-title' },
      }),
      notice,
      menu,
    ),
  );
  return { element, destroy: unbindKeys };
}
