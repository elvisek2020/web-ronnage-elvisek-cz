/**
 * The password reset e-mail (P1, ADR 0018, docs/milestones/P1.md §3.6): same structure as the
 * verification e-mail (`layout.ts`: text + HTML, button + plain link, expiry in hours or minutes,
 * every value escaped), texts `email.reset.*` from content/i18n/cs.yaml, `kind: 'reset_password'`.
 */
import {
  actionEmailTexts,
  expiryText,
  isHttpLink,
  renderActionHtml,
  renderActionText,
} from './layout';
import type { MailMessage, MailTranslate, PasswordResetEmailInput } from './types';

const KEY_PREFIX = 'email.reset';

/** Expiry sentence of the reset e-mail (hours for whole hours, else minutes rounded up). */
export function passwordResetExpiryText(ttlS: number, t: MailTranslate): string {
  return expiryText(KEY_PREFIX, ttlS, t);
}

export function buildPasswordResetEmail(
  input: PasswordResetEmailInput,
  translate: MailTranslate,
): MailMessage {
  if (!isHttpLink(input.link)) {
    throw new Error('Password reset link must be an http(s) URL');
  }
  const texts = actionEmailTexts(KEY_PREFIX, input.ttlS, translate);
  return {
    kind: 'reset_password',
    to: input.to,
    subject: texts.subject,
    text: renderActionText(texts, input.link),
    html: renderActionHtml(texts, input.link),
    actionUrl: input.link,
  };
}
