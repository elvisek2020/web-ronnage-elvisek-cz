/**
 * „Odhlásit se?“ over the title screen and the screen of an unconfirmed e-mail: signing out asks for the password again, so one stray
 * click must not do it. G1: a guest has no password, for him it is the end of his character.
 */
import type { Translate } from '../i18n/translator';
import type { OverlayHandle, OverlayHost } from './overlay';
import { openQuestionDialog } from './question-dialog';

export function openLogoutDialog(options: {
  t: Translate;
  overlays: OverlayHost;
  /** Name of the character of a guest; absent = a player. */
  guest?: string;
  confirm: () => void;
}): OverlayHandle {
  const { t, overlays, guest, confirm } = options;
  return openQuestionDialog({
    overlays,
    confirm,
    testId: 'logout',
    no: t('ui.title.logout_cancel'),
    ...(guest === undefined
      ? {
          title: t('ui.title.logout_title'),
          text: t('ui.title.logout_text'),
          yes: t('ui.title.logout'),
        }
      : {
          title: t('ui.guest.logout_title'),
          text: t('ui.guest.logout_text', { name: guest }),
          yes: t('ui.guest.logout_confirm'),
          danger: true,
        }),
  });
}
