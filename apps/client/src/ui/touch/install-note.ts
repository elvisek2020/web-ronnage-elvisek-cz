/** One line on the title screen: how an iPad puts the game on its home screen. With × it is gone for good. */
import type { Translate } from '../../i18n/translator';
import { el } from '../dom';
import type { InstallHint } from '../fullscreen';
import { icon } from '../icons';
import './install-note.css';

export interface InstallNoteOptions {
  readonly t: Translate;
  readonly hint: InstallHint | null;
  readonly storage: Pick<Storage, 'getItem' | 'setItem'> | null;
}

/** Of the device, not of the account: every iPad has a home screen of its own. */
export const INSTALL_NOTE_KEY = 'ronnage.install.v1';

/** Null = nothing to say: another browser, the icon itself, or the player closed it once. */
export function createInstallNote({ t, hint, storage }: InstallNoteOptions): HTMLElement | null {
  if (hint !== 'ipad' || storage?.getItem(INSTALL_NOTE_KEY)) return null;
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
    el('p', { className: 'install-note__text', text: t('ui.fullscreen.install_ipad') }),
    close,
  );
  close.addEventListener('click', () => {
    storage?.setItem(INSTALL_NOTE_KEY, '1');
    note.remove();
  });
  return note;
}
