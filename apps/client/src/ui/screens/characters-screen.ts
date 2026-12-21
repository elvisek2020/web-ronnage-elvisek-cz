import type { CharacterSummary, MetaResponse, PlayableClass } from '@ronnage/protocol';
import type { Translate } from '../../i18n/translator';
import { button, el, errorBox, field, showError, type Screen } from '../dom';
import { safeColor } from '../../util/color';
import { errorOf, nameRulesOf, validateCharacterForm, type FormError } from '../forms';

export interface CharactersScreenOptions {
  t: Translate;
  meta: MetaResponse;
  characters: readonly CharacterSummary[];
  maxCharacters: number;
  accountEmail: string | null;
  /** Creates the character; rejects with an `ApiError` shown in the form. */
  create: (name: string, classId: string) => Promise<void>;
  enter: (character: CharacterSummary) => void;
  logout: () => void;
  /** Shown when the screen opens (e.g. a rejected join). */
  notice?: FormError | null;
}

function swatch(color: string): HTMLSpanElement {
  const element = el('span', { className: 'swatch', attrs: { 'aria-hidden': 'true' } });
  // CSSOM from script is allowed by the CSP (no inline style attribute in markup).
  element.style.backgroundColor = safeColor(color);
  return element;
}

/** Character selection (cards with "Vstoupit do světa") and creation (name + class). */
export function createCharactersScreen(options: CharactersScreenOptions): Screen {
  const { t, meta, characters } = options;
  const classById = new Map(meta.classes.map((playable) => [playable.id, playable]));
  const notice = errorBox('panel__alert');
  showError(notice, t, options.notice ?? null);

  const header = el(
    'header',
    { className: 'panel__header' },
    el('h1', {
      className: 'panel__title',
      text: t(characters.length > 0 ? 'ui.characters.title_select' : 'ui.characters.title_create'),
    }),
    el(
      'div',
      { className: 'panel__account' },
      options.accountEmail
        ? el('span', { className: 'panel__muted', text: options.accountEmail })
        : null,
      button(t('ui.auth.logout'), options.logout, 'button button--ghost'),
    ),
  );

  const sections: HTMLElement[] = [];
  if (characters.length > 0) sections.push(characterList(t, characters, classById, options.enter));
  else sections.push(el('p', { className: 'panel__muted', text: t('ui.characters.empty') }));
  if (characters.length < options.maxCharacters) {
    sections.push(createForm(t, meta, options.create, characters.length > 0));
  }

  const element = el(
    'section',
    { className: 'screen screen--center' },
    el('div', { className: 'panel panel--wide' }, header, notice, ...sections),
  );
  return { element };
}

function characterList(
  t: Translate,
  characters: readonly CharacterSummary[],
  classById: ReadonlyMap<string, PlayableClass>,
  enter: (character: CharacterSummary) => void,
): HTMLElement {
  const list = el('ul', { className: 'character-list' });
  characters.forEach((character, index) => {
    const playable = classById.get(character.classId);
    const enterButton = button(
      t('ui.characters.enter'),
      () => enter(character),
      'button button--primary',
    );
    if (index === 0) enterButton.setAttribute('data-autofocus', '');
    list.append(
      el(
        'li',
        { className: 'character-card' },
        swatch(playable?.color ?? ''),
        el(
          'div',
          { className: 'character-card__info' },
          el('strong', { className: 'character-card__name', text: character.name }),
          el(
            'span',
            { className: 'character-card__meta panel__muted' },
            el('span', { text: playable ? t(playable.nameKey) : character.classId }),
            el('span', { text: t('ui.characters.level', { level: character.level }) }),
          ),
        ),
        enterButton,
      ),
    );
  });
  return list;
}

function createForm(
  t: Translate,
  meta: MetaResponse,
  create: (name: string, classId: string) => Promise<void>,
  withHeading: boolean,
): HTMLElement {
  const rules = nameRulesOf(meta);
  const name = field(t('ui.characters.name'), {
    type: 'text',
    name: 'character_name',
    autocomplete: 'off',
    spellcheck: 'false',
    maxlength: String(rules.maxLength),
    'aria-describedby': 'character-name-hint',
  });
  const hint = el('p', {
    className: 'field__hint',
    text: t('ui.characters.name_hint', { min: rules.minLength, max: rules.maxLength }),
    attrs: { id: 'character-name-hint' },
  });
  const nameError = errorBox('field__error');

  const classes = el('div', { className: 'class-cards' });
  meta.classes.forEach((playable, index) => {
    const radio = el('input', {
      className: 'class-card__radio',
      attrs: { type: 'radio', name: 'class_id', value: playable.id },
    });
    radio.checked = index === 0;
    classes.append(
      el(
        'label',
        { className: 'class-card' },
        radio,
        swatch(playable.color),
        el(
          'span',
          { className: 'class-card__text' },
          el('strong', { className: 'class-card__name', text: t(playable.nameKey) }),
          el('span', { className: 'class-card__description', text: t(playable.descriptionKey) }),
        ),
      ),
    );
  });
  const classFieldset = el(
    'fieldset',
    { className: 'fieldset' },
    el('legend', { className: 'field__label', text: t('ui.characters.class') }),
    classes,
  );

  const formError = errorBox();
  const submit = el('button', {
    className: 'button button--primary',
    text: t('ui.characters.create'),
    attrs: { type: 'submit' },
  });
  const form = el(
    'form',
    { className: 'form', attrs: { novalidate: '' } },
    withHeading
      ? el('h2', { className: 'panel__heading', text: t('ui.characters.title_create') })
      : null,
    name.wrapper,
    hint,
    nameError,
    classFieldset,
    formError,
    submit,
  );

  const selectedClass = () =>
    form.querySelector<HTMLInputElement>('input[name="class_id"]:checked')?.value ?? null;

  // Live feedback once the player has typed something; the server re-checks everything.
  name.input.addEventListener('input', () => {
    if (name.input.value.trim() === '') {
      showError(nameError, t, null);
      name.input.removeAttribute('aria-invalid');
      return;
    }
    const result = validateCharacterForm(name.input.value, selectedClass(), meta);
    const error = !result.ok && result.field === 'name' ? result.error : null;
    showError(nameError, t, error);
    name.input.setAttribute('aria-invalid', String(error !== null));
  });

  let busy = false;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (busy) return;
    const result = validateCharacterForm(name.input.value, selectedClass(), meta);
    if (!result.ok) {
      showError(result.field === 'name' ? nameError : formError, t, result.error);
      if (result.field === 'name') name.input.focus();
      return;
    }
    busy = true;
    submit.disabled = true;
    showError(formError, t, null);
    create(result.name, result.classId)
      .catch((failure: unknown) => showError(formError, t, errorOf(failure)))
      .finally(() => {
        busy = false;
        submit.disabled = false;
      });
  });

  return form;
}
