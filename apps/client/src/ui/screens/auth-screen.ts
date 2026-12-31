import { AUTH_LIMITS } from '@ronnage/protocol';
import { isApiError } from '../../api';
import type { Translate } from '../../i18n/translator';
import { createLogo } from '../backdrop';
import { button, el, errorBox, field, showError, type Screen } from '../dom';
import { errorOf, validateAuthForm, type AuthMode, type FormError } from '../forms';
import { isPhoneMode } from '../../input/phone-mode';
import { icon } from '../icons';
import { endWriting } from '../touch/keyboard';

export interface AuthScreenOptions {
  t: Translate;
  /** Resolves when logged in; rejects with an `ApiError` shown in the form. */
  login: (email: string, password: string) => Promise<void>;
  /** Registers and logs in; rejects with an `ApiError` shown in the form. */
  register: (email: string, password: string) => Promise<void>;
  /** Shown when the screen opens (e.g. "session expired"). */
  notice?: FormError | null;
  initialMode?: AuthMode;
  /** What the e-mail field holds at first (G1: the address a guest wants to correct). */
  email?: string;
  /**
   * M4.4: back to the title screen (Esc does the same). M4.9: the full-width "Hlavní nabídka"
   * button at the bottom of the panel, below "Zapomenuté heslo?" (the lobby's wording).
   */
  back?: () => void;
  /**
   * P1: "Zapomenuté heslo?" under the login form (only in login mode; the app passes it only when
   * `meta.passwordReset.enabled`). Receives what the e-mail field holds, for the prefill.
   */
  forgotPassword?: (email: string) => void;
  /**
   * G1: a guest is in this browser. `note` says in the registration what happens with his character; an address that has an account
   * already offers the login, which would leave him behind (the app asks first). Asked anew each time: a tab from before the guest hears of
   * him only when somebody wants to sign in.
   */
  guest?: () => { note: string | null } | null;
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
  email.input.value = options.email ?? '';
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
  // Sideways the keyboard of a phone leaves one row, without the labels over it (phone-keyboard.css).
  if (isPhoneMode())
    for (const { wrapper, input } of [email, password, confirm])
      input.placeholder = wrapper.textContent ?? '';
  const hint = el('p', {
    className: 'field__hint',
    text: t('ui.auth.password_hint', { min: AUTH_LIMITS.passwordMinLength }),
  });
  const verificationNotice = el('p', {
    className: 'panel__note',
    text: t('ui.auth.register_notice'),
  });
  const error = errorBox();
  /** The error is about what the fields hold, not an answer of the server: it goes with the next change of them. */
  let fieldError = false;
  // Both are in the form only while they are needed.
  const guestNote = el('p', { className: 'auth__guest' });
  /** „Přihlásit se“ under „Účet s tímto e-mailem už existuje“. */
  const taken = button(
    t('ui.entry.login'),
    () => {
      setMode('login');
      password.input.value = '';
      password.input.focus();
    },
    'button auth__taken',
  );
  const submit = el('button', { className: 'button button--primary', attrs: { type: 'submit' } });
  const forgotPassword = options.forgotPassword;
  const forgot = forgotPassword
    ? button(
        t('ui.reset.forgot_link'),
        () => {
          if (!busy) forgotPassword(email.input.value);
        },
        'button button--ghost button--small auth__forgot',
      )
    : null;

  const form = el(
    'form',
    { className: 'form', attrs: { id: 'auth-form', role: 'tabpanel', novalidate: '' } },
    email.wrapper,
    password.wrapper,
    hint,
    confirm.wrapper,
    error,
    submit,
    forgot,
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
    if (forgot) forgot.hidden = register;
    guestNote.textContent = (register && options.guest?.()?.note) || '';
    if (guestNote.textContent) form.prepend(guestNote);
    else guestNote.remove();
    submit.textContent = t(register ? 'ui.auth.submit_register' : 'ui.auth.submit_login');
    clearError();
  }

  function clearError(): void {
    fieldError = false;
    taken.remove();
    showError(error, t, null);
  }

  // Disabled while a request is in flight: its result navigates, so the player stays on the form.
  const back = options.back
    ? button(t('ui.lobby.back_to_title'), options.back, 'button button--ghost auth__home')
    : null;

  form.addEventListener('input', () => {
    if (fieldError) clearError();
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (busy) return;
    endWriting();
    const result = validateAuthForm(mode, {
      email: email.input.value,
      password: password.input.value,
      passwordConfirm: confirm.input.value,
    });
    if (!result.ok) {
      clearError();
      showError(error, t, result.error);
      fieldError = true;
      return;
    }
    busy = true;
    submit.disabled = true;
    if (back) back.disabled = true;
    if (forgot) forgot.disabled = true;
    clearError();
    const action = mode === 'register' ? options.register : options.login;
    action(result.email, result.password)
      .catch((failure: unknown) => {
        showError(error, t, errorOf(failure));
        if (options.guest?.() && isApiError(failure) && failure.code === 'email_taken') {
          submit.before(taken);
        }
        if (!isPhoneMode()) password.input.select();
      })
      .finally(() => {
        busy = false;
        submit.disabled = false;
        if (back) back.disabled = false;
        if (forgot) forgot.disabled = false;
      });
  });

  setMode(mode);
  if (options.notice) showError(error, t, options.notice);

  const element = el(
    'section',
    { className: 'screen screen--center screen--shell' },
    el(
      'div',
      { className: 'panel panel--narrow panel--glass' },
      el('h1', { className: 'panel__title panel__title--logo' }, createLogo(t, 'small')),
      el('p', { className: 'panel__subtitle', text: t('ui.auth.subtitle') }),
      tabs,
      form,
      back,
    ),
  );
  return { element };
}

/**
 * Small "← Zpět" button in the panel's top-left corner (M4.4; the forgotten-password, reset and
 * verify screens keep it, the login window has "Hlavní nabídka" at the bottom since M4.9).
 */
export function backButton(label: string, onClick: () => void): HTMLButtonElement {
  const element = el(
    'button',
    { className: 'button button--ghost button--small shell-back', attrs: { type: 'button' } },
    icon('back'),
    el('span', { text: label }),
  );
  element.addEventListener('click', onClick);
  return element;
}
