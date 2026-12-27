/**
 * „Vyber si jméno“ (G1, docs/modules/client-guest.md): a character that got its name as a guest gets its own one before the player enters
 * the world with it, once. The rules are those of the creation (`forms.ts`), the server decides. The character may still stand in the
 * world: for a while after a fight, or as long as another tab plays it (the link of the e-mail opens in a new one). The dialog says so and
 * tries again by itself for as long as it is open.
 */
import type { CharacterSummary, MetaResponse } from '@ronnage/protocol';
import { validateNewCharacterName } from '@ronnage/shared';
import { isApiError } from '../../api';
import type { Translate } from '../../i18n/translator';
import { button, el, errorBox, showError } from '../dom';
import { errorOf, nameError, nameRulesOf, type FormError } from '../forms';
import type { OverlayHandle, OverlayHost } from '../overlay';

/** The server takes ten names a minute from one account (`createCharacterPerAccount`), refused ones included. */
const NAME_RETRY_MS = 8_000;

export interface NameCharacterDialogOptions {
  t: Translate;
  overlays: OverlayHost;
  meta: MetaResponse;
  character: CharacterSummary;
  /** Resolves when the server took the name; rejects with an `ApiError` the dialog shows. */
  save: (name: string) => Promise<void>;
}

export function openNameCharacterDialog(options: NameCharacterDialogOptions): OverlayHandle {
  const { t, meta, character } = options;
  const rules = nameRulesOf(meta);
  let pending = false;
  /** A request is out: its answer belongs to the dialog, so nobody leaves it. While it only waits, everybody may. */
  let asking = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const input = el('input', {
    className: 'field__input',
    attrs: {
      id: 'name-dialog-input',
      type: 'text',
      name: 'character_name',
      autocomplete: 'off',
      autocapitalize: 'words',
      autocorrect: 'off',
      spellcheck: 'false',
      enterkeyhint: 'done',
      maxlength: String(rules.maxLength),
      'aria-describedby': 'name-dialog-rule name-dialog-error',
      'data-autofocus': '',
      'data-testid': 'name-input',
    },
  });
  // One line that keeps its height: the rule, what the dialog waits for, or the error.
  const rule = el('p', {
    className: 'field__hint',
    attrs: { id: 'name-dialog-rule', 'aria-live': 'polite' },
  });
  const error = errorBox();
  error.id = 'name-dialog-error';
  const submit = el('button', {
    className: 'button button--primary',
    text: t('ui.guest.name_save'),
    attrs: { type: 'submit', 'data-testid': 'name-save' },
  });
  const cancel = button(t('ui.guest.login_cancel'), () => handle.close(), 'button button--ghost');

  const say = (message: FormError | null, waiting = false) => {
    showError(error, t, message);
    rule.hidden = message !== null;
    const text = waiting
      ? t('ui.guest.name_waiting')
      : t('ui.characters.name_hint', { min: rules.minLength, max: rules.maxLength });
    // A screen reader says it once, not after every attempt.
    if (rule.textContent !== text) rule.textContent = text;
    if (message) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  };
  const busy = (next: boolean) => {
    pending = next;
    submit.disabled = next;
    input.readOnly = next;
    form.setAttribute('aria-busy', String(next));
  };
  const check = () => validateNewCharacterName(input.value, rules);

  const form = el(
    'form',
    { className: 'form', attrs: { novalidate: '' } },
    el('p', {
      className: 'name-dialog__text',
      text: t('ui.guest.name_text', { name: character.name }),
    }),
    el(
      'div',
      { className: 'field' },
      el('label', {
        className: 'field__label',
        text: t('ui.characters.name'),
        attrs: { for: 'name-dialog-input' },
      }),
      input,
    ),
    el('div', { className: 'name-dialog__message' }, rule, error),
    el('div', { className: 'shell-panel__actions' }, cancel, submit),
  );
  say(null);

  input.addEventListener('input', () => {
    const name = check();
    say(input.value.trim() === '' || name.ok ? null : nameError(name.reason, rules));
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (pending) return;
    const name = check();
    if (!name.ok) {
      say(nameError(name.reason, rules));
      input.focus();
      return;
    }
    busy(true);
    say(null);
    void send(name.name);
  });

  async function send(name: string): Promise<void> {
    asking = cancel.disabled = true;
    try {
      await options.save(name);
    } catch (failure) {
      asking = cancel.disabled = false;
      if (handle.closed) return;
      if (isApiError(failure) && failure.code === 'character_online') {
        say(null, true);
        timer = setTimeout(() => void send(name), NAME_RETRY_MS);
        return;
      }
      busy(false);
      say(errorOf(failure));
      input.focus();
      input.select();
    }
  }

  const handle: OverlayHandle = options.overlays.open({
    content: el(
      'section',
      { className: 'shell-panel name-dialog', attrs: { 'data-testid': 'name-dialog' } },
      el('h2', { className: 'shell-panel__title', text: t('ui.guest.name_title') }),
      form,
    ),
    label: t('ui.guest.name_title'),
    variant: 'center',
    // A stray click must not drop a half-typed name.
    closeOnScrim: false,
    keepOpen: () => asking,
    onClose: () => {
      if (timer) clearTimeout(timer);
    },
  });
  return handle;
}
