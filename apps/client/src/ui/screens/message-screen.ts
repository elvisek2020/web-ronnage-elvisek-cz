import type { Translate } from '../../i18n/translator';
import { createLogo } from '../backdrop';
import { button, el, type Screen } from '../dom';
import type { FormError } from '../forms';

export interface MessageScreenOptions {
  t: Translate;
  message: FormError;
  /** Error look (red accent, `role=alert`) instead of a neutral status. */
  error?: boolean;
  /** A second, quieter sentence (G1). */
  noteKey?: string;
  action?: { labelKey: string; run: () => void };
}

/** Centered panel with a single message: loading, or an error with a retry button. */
export function createMessageScreen(options: MessageScreenOptions): Screen {
  const { t, message, error = false, noteKey, action } = options;
  const text = el('p', {
    className: error ? 'panel__message panel__message--error' : 'panel__message',
    text: t(message.i18nKey, message.params),
    attrs: { role: error ? 'alert' : 'status' },
  });
  const actionButton = action
    ? button(t(action.labelKey), action.run, 'button button--primary')
    : null;
  actionButton?.setAttribute('data-autofocus', '');
  const element = el(
    'section',
    { className: 'screen screen--center screen--shell' },
    el(
      'div',
      { className: 'panel panel--narrow panel--glass' },
      el('h1', { className: 'panel__title panel__title--logo' }, createLogo(t, 'small')),
      text,
      noteKey ? el('p', { className: 'panel__muted', text: t(noteKey) }) : null,
      actionButton,
    ),
  );
  return { element };
}
