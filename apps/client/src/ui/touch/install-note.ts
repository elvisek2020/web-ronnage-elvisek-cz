/**
 * One line on the title screen: how an iPad or an iPhone puts the game on its home screen. With × it is gone for good. An iPhone hears of it
 * only after its first game: on the first visit it would stand before „Hrát“ for somebody who does not know yet what he would keep.
 */
import type { Translate } from '../../i18n/translator';
import { el } from '../dom';
import type { InstallHint } from '../fullscreen';
import { icon } from '../icons';
import './install-note.css';

export interface InstallNoteOptions {
  readonly t: Translate;
  readonly hint: InstallHint | null;
  readonly storage: Pick<Storage, 'getItem' | 'setItem'> | null;
  /** G1: a guest does not exist in the icon: he needs an account first. */
  readonly guest?: boolean;
}

/** Of the device, not of the account: every iPad has a home screen of its own. */
export const INSTALL_NOTE_KEY = 'ronnage.install.v1';

/** Somebody has played on this device (`phone/played.ts`). */
export const PLAYED_KEY = 'ronnage.played.v1';

/** Null = nothing to say: another browser, the icon itself, or the player closed it once. */
export function createInstallNote({
  t,
  hint,
  storage,
  guest = false,
}: InstallNoteOptions): HTMLElement | null {
  if ((hint !== 'ipad' && hint !== 'iphone') || storage?.getItem(INSTALL_NOTE_KEY)) return null;
  if (hint === 'iphone' && !storage?.getItem(PLAYED_KEY)) return null;
  const label = t('ui.touch.install_close');
  const close = el(
    'button',
    {
      className: 'install-note__close',
      attrs: { type: 'button', 'aria-label': label, title: label },
    },
    icon('close'),
  );
  const note = el(
    'div',
    { className: 'install-note', attrs: { 'data-testid': 'install-note' } },
    el('p', {
      className: 'install-note__text',
      text: t(guest ? 'ui.guest.install_note' : `ui.fullscreen.install_${hint}`),
    }),
    close,
  );
  close.addEventListener('click', () => {
    storage?.setItem(INSTALL_NOTE_KEY, '1');
    note.remove();
  });
  return note;
}
