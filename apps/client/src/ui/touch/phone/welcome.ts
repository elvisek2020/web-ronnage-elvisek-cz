/**
 * What a phone says once, between „Hrát“ and „Jak chceš hrát?“ (docs/modules/client-phone.md „Uvítání“): the game is best on a larger screen, here
 * is the link for it, and it can be played here as well. Only a phone (`isPhoneMode`) ever sees it; „O hře“ says the same again.
 */
import type { Translate } from '../../../i18n/translator';
import { isPhoneMode } from '../../../input/phone-mode';
import type { ShellHost } from '../../../session/shell-host';
import { button, el, type Screen } from '../../dom';
import { bindMenuKeys } from '../../overlay';
import { createLinkSender } from './send-link';
import './welcome.css';

/** Of the device, like the note about the home screen (`install-note.ts`): another phone is another screen. */
export const PHONE_WELCOME_KEY = 'ronnage.phone_welcome.v1';
/** The picture of the shared link (`index.html`): it is what the other device will show. */
const PICTURE = 'share.jpg';

export interface PhoneWelcomeOptions {
  readonly t: Translate;
  readonly play: () => void;
  readonly back: () => void;
}

export function createPhoneWelcome({ t, play, back }: PhoneWelcomeOptions): Screen {
  const picture = el('img', {
    className: 'phone-welcome__picture',
    attrs: { src: `${import.meta.env.BASE_URL}${PICTURE}`, alt: '', width: '1200', height: '630' },
  });
  // Without it the words have the page.
  picture.addEventListener('error', () => picture.remove());
  const here = button(t('ui.phone.play_here'), play, 'button button--primary');
  // Whoever hears the page instead of seeing it begins at this button.
  for (const [name, value] of [
    ['data-autofocus', ''],
    ['data-testid', 'phone-play-here'],
    ['aria-describedby', 'phone-best phone-best-text'],
  ] as const)
    here.setAttribute(name, value);
  const link = createLinkSender(t);
  const home = button(t('ui.lobby.back_to_title'), back, 'button button--ghost');
  const buttons = [here, link.button, home];
  const actions = el('div', { className: 'phone-welcome__actions' }, ...buttons);
  const element = el(
    'section',
    {
      className: 'screen screen--shell phone-welcome',
      attrs: { 'aria-labelledby': 'phone-best', 'data-testid': 'phone-welcome' },
    },
    el(
      'div',
      { className: 'phone-welcome__card' },
      picture,
      el(
        'div',
        { className: 'phone-welcome__words' },
        el('h1', {
          className: 'phone-welcome__title',
          text: t('ui.phone.best'),
          attrs: { id: 'phone-best' },
        }),
        el('p', {
          className: 'phone-welcome__text',
          text: t('ui.phone.best_text'),
          attrs: { id: 'phone-best-text' },
        }),
        actions,
        link.answer,
      ),
    ),
  );
  return { element, destroy: bindMenuKeys(actions, () => buttons) };
}

/** „Hrát“ of somebody who is not signed in: on a phone that has not seen it the welcome first, else straight on. */
export function welcomePhone(
  shell: Pick<ShellHost, 't' | 'hud' | 'navigate'> & { readonly showTitle: () => void },
  storage: Pick<Storage, 'getItem' | 'setItem'> | null,
  next: () => void,
): void {
  if (!isPhoneMode() || storage?.getItem(PHONE_WELCOME_KEY)) {
    next();
    return;
  }
  shell.navigate('phone_welcome');
  shell.hud.show(
    createPhoneWelcome({
      t: shell.t,
      play: () => {
        // Seen is not read: whoever went back is told again.
        storage?.setItem(PHONE_WELCOME_KEY, '1');
        next();
      },
      back: () => shell.showTitle(),
    }),
  );
}

/** The same in „O hře“, for whoever wants the link later; null = no phone. */
export function phoneAdvice(t: Translate): HTMLElement | null {
  if (!isPhoneMode()) return null;
  const link = createLinkSender(t);
  return el(
    'div',
    { className: 'phone-advice', attrs: { 'data-testid': 'phone-advice' } },
    el('p', { className: 'about__text', text: t('ui.phone.best') }),
    link.button,
    link.answer,
  );
}
