/**
 * The verification e-mail (M4.1, docs/milestones/M4.1.md §6.3): Czech, gender-neutral, text +
 * HTML (tables, inline styles, `color-scheme: light`), link as a button and as a plain URL, expiry
 * stated. Every text comes from `email.verify.*` in content/i18n/cs.yaml; the layout is shared with
 * the password reset e-mail (`layout.ts`).
 */
import {
  actionEmailTexts,
  expiryText,
  isHttpLink,
  renderActionHtml,
  renderActionText,
} from './layout';
import type { MailMessage, MailTranslate, VerificationEmailInput } from './types';

export { escapeHtml } from './layout';

const KEY_PREFIX = 'email.verify';

/** Expiry sentence: whole hours when the TTL is a multiple of an hour, otherwise minutes (rounded up). */
export function verificationExpiryText(ttlS: number, t: MailTranslate): string {
  return expiryText(KEY_PREFIX, ttlS, t);
}

export function buildVerificationEmail(
  input: VerificationEmailInput,
  translate: MailTranslate,
): MailMessage {
  if (!isHttpLink(input.link)) {
    throw new Error('Verification link must be an http(s) URL');
  }
  const texts = {
    ...actionEmailTexts(KEY_PREFIX, input.ttlS, translate),
    ...(input.character === undefined
      ? {}
      : { note: translate(`${KEY_PREFIX}.character`, { name: input.character }) }),
  };
  return {
    kind: 'verify_email',
    to: input.to,
    subject: texts.subject,
    text: renderActionText(texts, input.link),
    html: renderActionHtml(texts, input.link),
    actionUrl: input.link,
  };
}
