/**
 * „Odhlásit se?“ over the title screen and the screen of an unconfirmed e-mail: signing out asks for the
 * password again, so one stray click must not do it. The focus starts on „Zrušit“, which Esc and a click
 * beside the dialog mean as well (`overlay.ts`).
 */
import type { Translate } from '../i18n/translator';
import { button, el } from './dom';
import type { OverlayHandle, OverlayHost } from './overlay';

export function openLogoutDialog(options: {
  t: Translate;
  overlays: OverlayHost;
  confirm: () => void;
}): OverlayHandle {
  const { t } = options;
  const cancel = button(t('ui.title.logout_cancel'), () => handle.close(), 'button button--ghost');
  cancel.setAttribute('data-autofocus', '');
  cancel.setAttribute('data-testid', 'logout-cancel');
  const confirm = button(
    t('ui.title.logout'),
    () => {
      handle.close();
      options.confirm();
    },
    'button button--primary',
  );
  confirm.setAttribute('data-testid', 'logout-confirm');
  const handle: OverlayHandle = options.overlays.open({
    content: el(
      'section',
      { className: 'shell-panel logout-dialog' },
      el('h2', { className: 'shell-panel__title', text: t('ui.title.logout_title') }),
      el('p', { className: 'logout-dialog__text', text: t('ui.title.logout_text') }),
      el('div', { className: 'shell-panel__actions' }, cancel, confirm),
    ),
    label: t('ui.title.logout_title'),
    variant: 'center',
  });
  return handle;
}
