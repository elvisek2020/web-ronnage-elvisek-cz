import { AUTH_LIMITS } from '@ronnage/protocol';
import type { Translate } from '../../i18n/translator';
import { createLogo } from '../backdrop';
import { button, el, errorBox, field, showError, type Screen } from '../dom';
import type { FormError } from '../forms';
import {
  forgotFailure,
  forgotSubmitLabel,
  resetValidity,
  validateForgotEmail,
} from '../reset-model';
import { CooldownTicker, cooldownAfter } from '../verify-model';

export interface ForgotPasswordScreenOptions {
  t: Translate;
  /** Prefill (what the player typed into the login form), may be empty. */
  initialEmail?: string;
  /** `meta.passwordReset.linkTtlS`: validity line after a request. */
  linkTtlS: number;
  /** `meta.passwordReset.resendCooldownS`: "Poslat odkaz" stays disabled this long after a send. */
  resendCooldownS: number;
  /** `POST /api/auth/password-reset/request`; rejects with an `ApiError` (429, network). */
  request: (email: string) => Promise<void>;
  /** "Zpět na přihlášení". */
  back: () => void;
  /** Wall clock in ms (tests). */
  now?: () => number;
}

/**
 * "Zapomenuté heslo" (P1, ADR 0018): asks for a reset link. The server answers the same way for
 * every address, so the confirmation never says whether the account exists ("Pokud k adrese …
 * existuje účet …").
 */
export function createForgotPasswordScreen(options: ForgotPasswordScreenOptions): Screen {
  const { t } = options;
  const now = options.now ?? (() => Date.now());

  const email = field(t('ui.auth.email'), {
    type: 'email',
    name: 'email',
    autocomplete: 'email',
    inputmode: 'email',
    maxlength: String(AUTH_LIMITS.emailMaxLength),
    spellcheck: 'false',
  });
  email.input.value = options.initialEmail?.trim() ?? '';
  email.input.setAttribute('data-autofocus', '');

  const error = errorBox();
  const submit = el('button', { className: 'button button--primary', attrs: { type: 'submit' } });
  const sent = el('div', { className: 'reset__sent', attrs: { role: 'status' } });
  sent.hidden = true;

  let busy = false;
  let cooling = false;
  const refresh = () => {
    submit.disabled = busy || cooling;
  };
  const ticker = new CooldownTicker({
    now,
    onChange: (remaining) => {
      cooling = remaining > 0;
      const label = forgotSubmitLabel(remaining);
      submit.textContent = t(label.i18nKey, label.params);
      refresh();
    },
  });

  const showSent = (address: string) => {
    const validity = resetValidity(options.linkTtlS);
    const lines: FormError[] = [
      { i18nKey: 'ui.reset.forgot_sent', params: { email: address } },
      validity,
      { i18nKey: 'ui.reset.forgot_sent_hint' },
    ];
    sent.replaceChildren(
      ...lines.map((line, index) =>
        el('p', {
          className: index === 0 ? 'reset__sent-main' : 'panel__muted',
          text: t(line.i18nKey, line.params),
        }),
      ),
    );
    sent.hidden = false;
  };

  const form = el(
    'form',
    { className: 'form', attrs: { novalidate: '' } },
    email.wrapper,
    error,
    submit,
  );
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (busy || cooling) return;
    const result = validateForgotEmail(email.input.value);
    if (!result.ok) {
      showError(error, t, result.error);
      email.input.setAttribute('aria-invalid', 'true');
      email.input.focus();
      return;
    }
    email.input.removeAttribute('aria-invalid');
    showError(error, t, null);
    busy = true;
    refresh();
    options
      .request(result.email)
      .then(
        () => {
          showSent(result.email);
          ticker.start(cooldownAfter(now(), options.resendCooldownS));
        },
        (failure: unknown) => showError(error, t, forgotFailure(failure)),
      )
      .finally(() => {
        busy = false;
        refresh();
      });
  });

  ticker.start(null);

  const backToLogin = button(t('ui.reset.back_to_login'), options.back, 'button button--ghost');
  const element = el(
    'section',
    { className: 'screen screen--center screen--shell' },
    el(
      'div',
      { className: 'panel panel--narrow panel--glass reset' },
      el('h1', { className: 'panel__title panel__title--logo' }, createLogo(t, 'small')),
      el('h2', { className: 'reset__title', text: t('ui.reset.forgot_title') }),
      el('p', { className: 'panel__subtitle', text: t('ui.reset.forgot_text') }),
      form,
      sent,
      el('div', { className: 'reset__actions' }, backToLogin),
    ),
  );
  return { element, destroy: () => ticker.stop() };
}
