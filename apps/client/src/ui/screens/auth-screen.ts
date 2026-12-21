import { AUTH_LIMITS } from '@ronnage/protocol';
import type { Translate } from '../../i18n/translator';
import { el, errorBox, field, showError, type Screen } from '../dom';
import { errorOf, validateAuthForm, type AuthMode, type FormError } from '../forms';

export interface AuthScreenOptions {
  t: Translate;
  /** Resolves when logged in; rejects with an `ApiError` shown in the form. */
  login: (email: string, password: string) => Promise<void>;
  /** Registers and logs in; rejects with an `ApiError` shown in the form. */
  register: (email: string, password: string) => Promise<void>;
  /** Shown when the screen opens (e.g. "session expired"). */
  notice?: FormError | null;
  initialMode?: AuthMode;
}

/** Login / registration with two tabs sharing one form. */
export function createAuthScreen(options: AuthScreenOptions): Screen {
  const { t } = options;
  let mode: AuthMode = options.initialMode ?? 'login';
  let busy = false;

  const tabs = el('div', {
    className: 'tabs',
    attrs: { role: 'tablist', 'aria-label': t('app.title') },
  });
  const tabButtons = new Map<AuthMode, HTMLButtonElement>();
  for (const [tabMode, key] of [
    ['login', 'ui.auth.tab_login'],
    ['register', 'ui.auth.tab_register'],
  ] as const) {
    const tab = el('button', {
      className: 'tabs__tab',
      text: t(key),
      attrs: {
        type: 'button',
        role: 'tab',
        id: `auth-tab-${tabMode}`,
        'aria-controls': 'auth-form',
      },
    });
    tab.addEventListener('click', () => setMode(tabMode));
    tabButtons.set(tabMode, tab);
    tabs.append(tab);
  }

  const email = field(t('ui.auth.email'), {
    type: 'email',
    name: 'email',
    autocomplete: 'email',
    inputmode: 'email',
    maxlength: String(AUTH_LIMITS.emailMaxLength),
    spellcheck: 'false',
  });
  const password = field(t('ui.auth.password'), {
    type: 'password',
    name: 'password',
    maxlength: String(AUTH_LIMITS.passwordMaxLength),
  });
  const confirm = field(t('ui.auth.password_confirm'), {
    type: 'password',
    name: 'password_confirm',
    autocomplete: 'new-password',
    maxlength: String(AUTH_LIMITS.passwordMaxLength),
  });
  const hint = el('p', {
    className: 'field__hint',
    text: t('ui.auth.password_hint', { min: AUTH_LIMITS.passwordMinLength }),
  });
  const verificationNotice = el('p', {
    className: 'panel__note',
    text: t('ui.auth.no_email_verification'),
  });
  const error = errorBox();
  const submit = el('button', { className: 'button button--primary', attrs: { type: 'submit' } });

  const form = el(
    'form',
    { className: 'form', attrs: { id: 'auth-form', role: 'tabpanel', novalidate: '' } },
    email.wrapper,
    password.wrapper,
    hint,
    confirm.wrapper,
    error,
    submit,
    verificationNotice,
  );

  function setMode(next: AuthMode): void {
    mode = next;
    const register = mode === 'register';
    for (const [tabMode, tab] of tabButtons) {
      tab.setAttribute('aria-selected', String(tabMode === mode));
      tab.tabIndex = tabMode === mode ? 0 : -1;
    }
    form.setAttribute('aria-labelledby', `auth-tab-${mode}`);
    password.input.autocomplete = register ? 'new-password' : 'current-password';
    hint.hidden = !register;
    confirm.wrapper.hidden = !register;
    confirm.input.disabled = !register;
    verificationNotice.hidden = !register;
    submit.textContent = t(register ? 'ui.auth.submit_register' : 'ui.auth.submit_login');
    showError(error, t, null);
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (busy) return;
    const result = validateAuthForm(mode, {
      email: email.input.value,
      password: password.input.value,
      passwordConfirm: confirm.input.value,
    });
    if (!result.ok) {
      showError(error, t, result.error);
      return;
    }
    busy = true;
    submit.disabled = true;
    showError(error, t, null);
    const action = mode === 'register' ? options.register : options.login;
    action(result.email, result.password)
      .catch((failure: unknown) => {
        showError(error, t, errorOf(failure));
        password.input.select();
      })
      .finally(() => {
        busy = false;
        submit.disabled = false;
      });
  });

  setMode(mode);
  if (options.notice) showError(error, t, options.notice);

  const element = el(
    'section',
    { className: 'screen screen--center' },
    el(
      'div',
      { className: 'panel panel--narrow' },
      el('h1', { className: 'panel__title', text: t('app.title') }),
      el('p', { className: 'panel__subtitle', text: t('ui.auth.subtitle') }),
      tabs,
      form,
    ),
  );
  return { element };
}
