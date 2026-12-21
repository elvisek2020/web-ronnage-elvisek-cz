/** "O hře" panel (M4.4 §3.7): a short description, credits and the client version. */
import type { Translate } from '../i18n/translator';
import { button, el, type Screen } from './dom';

export interface AboutPanelOptions {
  t: Translate;
  /** Client build version (`__APP_VERSION__`). */
  version: string;
  close: () => void;
}

export function createAboutPanel(options: AboutPanelOptions): Screen {
  const { t } = options;
  const close = button(t('ui.about.close'), options.close, 'button button--primary');
  close.setAttribute('data-autofocus', '');
  const element = el(
    'section',
    { className: 'shell-panel about' },
    el('h2', { className: 'shell-panel__title', text: t('ui.about.title') }),
    el('p', { className: 'about__text', text: t('ui.about.text') }),
    el('h3', { className: 'shell-panel__heading', text: t('ui.about.credits_title') }),
    el('p', { className: 'about__text', text: t('ui.about.credits_text') }),
    el('p', {
      className: 'shell-panel__muted',
      text: t('ui.about.version', { version: options.version }),
    }),
    el('div', { className: 'shell-panel__actions' }, close),
  );
  return { element };
}
