/**
 * "Smazat postavu?" confirmation (M4.11, ADR 0042, docs/milestones/M4.11.md §9.3), opened from the
 * lobby as a centred overlay (focus trap, Esc closes, focus returns to the opener). The player has
 * to type the character's name: "Smazat natrvalo" stays disabled until it matches
 * (`confirmNameMatches`, the same rule the server applies). The request itself is the lobby's
 * `deleteCharacter` option (the app reloads the lobby on success and on 404); every other failure
 * is shown in the dialog's error box. The decision logic lives in `lobby-model.ts`
 * (`deleteDialogState`).
 * Round 1 polish: the dialog names the character in bold with its class and level ("Strážce ·
 * Úroveň 1"), and the mismatch hint and the error share one message line. Round 2: that line
 * takes no room while it is empty (no gap between the input and the buttons), the backdrop is
 * darker and the warning names the items and gold that go with the character. Round 3: the line
 * keeps its height from the start (the dialog no longer moves when a hint appears) and always
 * says something useful (`deleteDialogHint`): a neutral "case and diacritics count" while typing,
 * the red mismatch only after the field was left or Enter was pressed, "Jméno souhlasí." once it
 * matches; the enabled confirm button gets a red ring, and the focus starts in the name field.
 */
import { AUTH_LIMITS, type CharacterSummary } from '@ronnage/protocol';
import type { MessageParams, Translate } from '../../i18n/translator';
import { button, el, errorBox, showError } from '../dom';
import { errorOf } from '../forms';
import { DELETE_DIALOG_HINT_KEYS, deleteDialogHint, deleteDialogState } from '../lobby-model';
import type { OverlayHandle, OverlayHost } from '../overlay';
import { fixedShellPanel } from '../shell-panel';

export interface DeleteCharacterDialogOptions {
  t: Translate;
  overlays: OverlayHost;
  character: CharacterSummary;
  /** Translated class name of the character (the subject line "Strážce · Úroveň 1"). */
  classLabel?: string;
  /** Sends the delete; resolves when it is done (the app reloads the lobby), rejects with an `ApiError`. */
  confirm: (confirmName: string) => Promise<void>;
  /** After the dialog closed (any way). */
  onClosed?: () => void;
}

let dialogCounter = 0;

/** Placeholder the name is formatted as, then split on (a private-use character, never a name). */
const NAME_MARK = '\uE000';

/**
 * A translated sentence with the `{name}` parameter rendered in bold: the text is formatted with a
 * marker for the name and split around it, so the translation keeps its own word order.
 */
export function sentenceWithName(
  t: Translate,
  key: string,
  name: string,
  params: MessageParams = {},
): Node[] {
  const parts = t(key, { ...params, name: NAME_MARK }).split(NAME_MARK);
  const out: Node[] = [];
  parts.forEach((part, index) => {
    if (index > 0) out.push(el('strong', { className: 'delete-dialog__name', text: name }));
    if (part !== '') out.push(document.createTextNode(part));
  });
  return out;
}

export function openDeleteCharacterDialog(options: DeleteCharacterDialogOptions): OverlayHandle {
  const { t, character } = options;
  const id = `delete-character-${++dialogCounter}`;
  let handle: OverlayHandle | null = null;
  const close = () => handle?.close();

  const input = el('input', {
    className: 'field__input delete-dialog__input',
    attrs: {
      id: `${id}-input`,
      type: 'text',
      name: 'confirm_name',
      autocomplete: 'off',
      spellcheck: 'false',
      autocapitalize: 'off',
      autocorrect: 'off',
      maxlength: String(AUTH_LIMITS.rawFieldMaxLength),
      'aria-describedby': `${id}-prompt ${id}-hint ${id}-error`,
      'data-autofocus': '',
      'data-testid': 'delete-confirm-input',
    },
  });
  const hint = el('p', {
    className: 'field__hint delete-dialog__hint',
    attrs: { id: `${id}-hint`, 'aria-live': 'polite' },
  });
  const error = errorBox('form__error delete-dialog__error');
  error.id = `${id}-error`;
  // One line for the hint and the error (they never show at once: typing clears the error); it
  // keeps its height while empty (lobby.css), so nothing moves.
  const messages = el('div', { className: 'delete-dialog__messages' }, hint, error);

  const submit = el('button', {
    className: 'button delete-dialog__confirm',
    text: t('ui.character_delete.confirm'),
    attrs: { type: 'submit', 'data-testid': 'delete-confirm' },
  });
  const cancel = button(t('ui.character_delete.cancel'), close, 'button button--ghost');
  cancel.setAttribute('data-testid', 'delete-cancel');

  const fields = el(
    'div',
    { className: 'form' },
    el(
      'div',
      { className: 'delete-dialog__subject' },
      el('strong', { className: 'delete-dialog__subject-name', text: character.name }),
      el('span', {
        className: 'delete-dialog__subject-meta',
        text: [options.classLabel ?? null, t('ui.characters.level', { level: character.level })]
          .filter((part): part is string => part !== null && part !== '')
          .join(' · '),
      }),
    ),
    el(
      'p',
      { className: 'delete-dialog__warning' },
      ...sentenceWithName(t, 'ui.character_delete.warning', character.name),
    ),
    el(
      'p',
      { className: 'delete-dialog__prompt', attrs: { id: `${id}-prompt` } },
      ...sentenceWithName(t, 'ui.character_delete.prompt', character.name),
    ),
    el(
      'div',
      { className: 'field' },
      el('label', {
        className: 'field__label',
        text: t('ui.character_delete.input_label'),
        attrs: { for: `${id}-input` },
      }),
      input,
    ),
  );
  const form = el(
    'form',
    { className: 'form delete-dialog__form', attrs: { novalidate: '' } },
    fields,
    messages,
    el('div', { className: 'shell-panel__actions delete-dialog__actions' }, cancel, submit),
  );

  let pending = false;
  /** The player left the field or pressed Enter: a mismatch is now worth a warning. */
  let committed = false;
  const refresh = () => {
    const state = deleteDialogState(input.value, character.name, pending);
    submit.disabled = !state.confirmEnabled;
    submit.classList.toggle('delete-dialog__confirm--armed', state.confirmEnabled);
    const kind = deleteDialogHint(input.value, character.name, pending, committed);
    const key = DELETE_DIALOG_HINT_KEYS[kind];
    // The hint stays rendered (a polite live region must exist before its text changes).
    const text = key !== null && error.hidden ? t(key) : '';
    if (hint.textContent !== text) hint.textContent = text;
    hint.dataset.kind = kind;
  };
  const setPending = (next: boolean) => {
    pending = next;
    cancel.disabled = next;
    input.readOnly = next;
    submit.textContent = t(next ? 'ui.character_delete.pending' : 'ui.character_delete.confirm');
    form.setAttribute('aria-busy', String(next));
    refresh();
  };

  input.addEventListener('input', () => {
    if (!error.hidden) showError(error, t, null);
    input.removeAttribute('aria-invalid');
    committed = false;
    refresh();
  });
  // Enter with a wrong name: the browser skips the implicit submission (the submit button is
  // disabled), so the field is committed here and the warning shows.
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || pending || !submit.disabled) return;
    if (input.value.trim() === '') return;
    committed = true;
    refresh();
  });
  input.addEventListener('blur', () => {
    if (pending || input.value.trim() === '') return;
    committed = true;
    refresh();
  });

  // Enter in the input submits the form; the submit handler re-checks the state, so a disabled
  // button cannot be bypassed from the keyboard.
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (pending) return;
    if (!deleteDialogState(input.value, character.name, false).confirmEnabled) {
      committed = true;
      refresh();
      return;
    }
    const typed = input.value;
    showError(error, t, null);
    // The confirm button is about to be disabled: keep the focus inside the dialog.
    if (document.activeElement === submit) input.focus();
    setPending(true);
    options.confirm(typed).then(
      () => {
        if (!handle?.closed) close();
      },
      (failure: unknown) => {
        if (handle?.closed) return;
        showError(error, t, errorOf(failure));
        setPending(false);
        input.setAttribute('aria-invalid', 'true');
        input.focus();
        input.select();
      },
    );
  });

  refresh();

  const element = fixedShellPanel(
    'delete-dialog',
    fields,
    el('h2', { className: 'shell-panel__title', text: t('ui.character_delete.title') }),
    form,
  );
  element.setAttribute('data-testid', 'delete-dialog');

  handle = options.overlays.open({
    content: element,
    label: t('ui.character_delete.title'),
    variant: 'center',
    // A stray click next to the dialog must not drop a half-typed confirmation; Esc still closes,
    // except while the request is in flight (fix round 4: its failure, e.g. 409 character_online,
    // would otherwise be dropped with the dialog and the player would get no message).
    closeOnScrim: false,
    keepOpen: () => pending,
    onClose: () => options.onClosed?.(),
  });
  return handle;
}
