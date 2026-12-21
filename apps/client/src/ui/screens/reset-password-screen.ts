import { AUTH_LIMITS } from '@ronnage/protocol';
import type { Translate } from '../../i18n/translator';
import { createLogo } from '../backdrop';
import { button, el, errorBox, field, showError, type Screen } from '../dom';
import { PASSWORDS_MISMATCH_KEY, type FormError } from '../forms';
import { confirmFailure, validateNewPassword } from '../reset-model';

export interface ResetPasswordScreenOptions {
  t: Translate;
  /**
   * `POST /api/auth/password-reset/confirm` with the token from the link; resolves after the app
   * moved on to the success message. Rejects with an `ApiError`.
   */
  confirm: (password: string) => Promise<void>;
  /** The link turned out dead (invalid, used, superseded, expired): message + "Poslat nový odkaz". */
  deadLink: (message: FormError) => void;
  /** "Zpět na přihlášení". */
  back: () => void;
}

/**
 * "Nové heslo" (P1, ADR 0018): the page of the reset link. Two password fields with the
 * registration policy; policy, limit and network errors stay in the form, a dead link leaves it.
 */
export function createResetPasswordScreen(options: ResetPasswordScreenOptions): Screen {
  const { t } = options;
  const limits = { maxlength: String(AUTH_LIMITS.passwordMaxLength) };
  const password = field(t('ui.reset.password'), {
    type: 'password',
    name: 'new-password',
    autocomplete: 'new-password',
    ...limits,
  });
  password.input.setAttribute('data-autofocus', '');
  const confirm = field(t('ui.reset.password_confirm'), {
    type: 'password',
    name: 'new-password-confirm',
    autocomplete: 'new-password',
    ...limits,
  });
  const hint = el('p', {
    className: 'field__hint',
    text: t('ui.auth.password_hint', { min: AUTH_LIMITS.passwordMinLength }),
  });
  const error = errorBox();
  const submit = el('button', {
    className: 'button button--primary',
    text: t('ui.reset.submit'),
    attrs: { type: 'submit' },
  });
  const backToLogin = button(t('ui.reset.back_to_login'), options.back, 'button button--ghost');

  let busy = false;
  const setBusy = (next: boolean) => {
    busy = next;
    submit.disabled = next;
    backToLogin.disabled = next;
  };

  const form = el(
    'form',
    { className: 'form', attrs: { novalidate: '' } },
    password.wrapper,
    hint,
    confirm.wrapper,
    error,
    submit,
  );
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (busy) return;
    const problem = validateNewPassword(password.input.value, confirm.input.value);
    if (problem) {
      showError(error, t, problem);
      (problem.i18nKey === PASSWORDS_MISMATCH_KEY ? confirm : password).input.select();
      return;
    }
    showError(error, t, null);
    setBusy(true);
    options.confirm(password.input.value).then(
      () => setBusy(false),
      (failure: unknown) => {
        setBusy(false);
        const outcome = confirmFailure(failure);
        if (outcome.kind === 'link') {
          options.deadLink(outcome.message);
          return;
        }
        showError(error, t, outcome.message);
      },
    );
  });

  const element = el(
    'section',
    { className: 'screen screen--center screen--shell' },
    el(
      'div',
      { className: 'panel panel--narrow panel--glass reset' },
      el('h1', { className: 'panel__title panel__title--logo' }, createLogo(t, 'small')),
      el('h2', { className: 'reset__title', text: t('ui.reset.title') }),
      el('p', { className: 'panel__subtitle', text: t('ui.reset.text') }),
      form,
      el('div', { className: 'reset__actions' }, backToLogin),
    ),
  );
  return { element };
}
