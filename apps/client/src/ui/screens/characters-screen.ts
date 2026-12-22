import type { CharacterSummary, MetaResponse } from '@ronnage/protocol';
import type { Appearance } from '@ronnage/shared';
import type { Translate } from '../../i18n/translator';
import { createCharacterPreview, type CharacterPreview } from '../../render/character-preview';
import { safeColor } from '../../util/color';
import { createAppearancePanel } from '../appearance-panel';
import { button, el, errorBox, field, showError, type Screen } from '../dom';
import { errorOf, nameRulesOf, validateCharacterForm, type FormError } from '../forms';
import {
  applyListKey,
  canCreateCharacter,
  captionForCharacter,
  captionForNewCharacter,
  initialSelection,
  listKeyAction,
  lobbyView,
  previewSubjectOf,
  slotParams,
  type LobbySelectionHint,
  type LobbyView,
  type PreviewCaption,
} from '../lobby-model';

export interface CharactersScreenOptions {
  t: Translate;
  meta: MetaResponse;
  characters: readonly CharacterSummary[];
  maxCharacters: number;
  accountEmail: string | null;
  /**
   * Creates the character; rejects with an `ApiError` shown in the form. M4.3: `appearance` is the
   * chosen `slot -> option` map (absent = class defaults on the server).
   */
  create: (
    name: string,
    classId: string,
    appearance?: Readonly<Record<string, string>>,
  ) => Promise<void>;
  enter: (character: CharacterSummary) => void;
  logout: () => void;
  /** Shown when the screen opens (e.g. a rejected join). */
  notice?: FormError | null;
  /** M4.4: "Hlavní nabídka" – back to the title screen (W1 passes it, W4 shows the button). */
  backToTitle?: () => void;
  /** M4.4: pixel ratio cap of the 3D preview (`qualityProfile(settings).pixelRatioCap`). */
  previewPixelRatioCap?: number;
  /** M4.3: rigged GLB model in the preview (`qualityProfile(settings).models`); default true. */
  previewModels?: boolean;
  /** P1.2: the app's maintenance note (ui/maintenance-note.ts), placed under the header. */
  maintenanceNote?: HTMLElement | null;
}

/**
 * Selection memory for the page lifetime (nothing is persisted): coming back from the world
 * selects the same character again, a just created character is selected once it is listed.
 */
const selectionHint: LobbySelectionHint = { id: null, createdName: null };

function swatch(color: string): HTMLSpanElement {
  const element = el('span', { className: 'swatch', attrs: { 'aria-hidden': 'true' } });
  // CSSOM from script is allowed by the CSP (no inline style attribute in markup).
  element.style.backgroundColor = safeColor(color);
  return element;
}

/**
 * Lobby (M4.4 §3.4): the left panel lists the characters (single selection, arrows + Enter or
 * double-click to enter) with "Vstoupit do světa" and "Nová postava" (swaps in the create form),
 * the right side shows a live 3D preview of the selected character – or of the class and
 * appearance chosen in the create form (M4.3: one row per appearance slot, "Náhodně", "Výchozí
 * vzhled"; a class change resets the look to that class's defaults). Without characters the
 * create form is shown directly. The screen itself is
 * transparent; the lobby art backdrop is drawn behind it by the HUD.
 */
export function createCharactersScreen(options: CharactersScreenOptions): Screen {
  const { t, meta, characters } = options;
  const classById = new Map(meta.classes.map((playable) => [playable.id, playable]));
  const canCreate = canCreateCharacter(characters.length, options.maxCharacters);

  let selected = initialSelection(characters, selectionHint);
  selectionHint.createdName = null;
  if (selected >= 0) selectionHint.id = characters[selected]?.id ?? null;
  let creating = false;
  let view: LobbyView = lobbyView(characters.length, options.maxCharacters, creating);

  const notice = errorBox('panel__alert');
  showError(notice, t, options.notice ?? null);

  // --- right: preview stage ------------------------------------------------------------------
  const previewBox = el('div', { className: 'lobby__preview' });
  const captionName = el('strong', { className: 'lobby__caption-name' });
  const captionClass = el('span', { className: 'lobby__caption-meta' });
  const captionLevel = el('span', { className: 'lobby__caption-meta' });
  const caption = el(
    'figcaption',
    { className: 'lobby__caption', attrs: { 'aria-live': 'polite' } },
    captionName,
    captionClass,
    captionLevel,
  );
  const rotateHint = el('p', {
    className: 'lobby__hint',
    text: t('ui.appearance.rotate_hint'),
  });
  const stage = el('figure', { className: 'lobby__stage' }, previewBox, caption, rotateHint);

  const preview: CharacterPreview | null = createCharacterPreview({
    container: previewBox,
    label: t('ui.lobby.preview_new'),
    ...(options.previewPixelRatioCap !== undefined
      ? { pixelRatioCap: options.previewPixelRatioCap }
      : {}),
    ...(options.previewModels !== undefined ? { models: options.previewModels } : {}),
  });
  if (!preview) {
    rotateHint.hidden = true;
    previewBox.classList.add('lobby__preview--unavailable');
    previewBox.append(
      el('p', { className: 'lobby__preview-note', text: t('ui.lobby.preview_unavailable') }),
    );
  }

  const showCaption = (
    value: PreviewCaption,
    appearance: Readonly<Record<string, string>> | null = null,
  ): void => {
    const className = value.classNameKey ? t(value.classNameKey) : value.classId;
    captionName.textContent = value.name ?? t('ui.lobby.preview_new');
    captionClass.textContent = className ? t('ui.lobby.selected_class', { name: className }) : '';
    captionClass.hidden = className === '';
    captionLevel.textContent =
      value.level === null ? '' : t('ui.characters.level', { level: value.level });
    captionLevel.hidden = value.level === null;
    preview?.setLabel(
      value.name === null
        ? t('ui.lobby.preview_new')
        : t('ui.lobby.preview_label', { name: value.name }),
    );
    preview?.show(value.classId ? previewSubjectOf(value.classId, meta.classes, appearance) : null);
  };

  // --- left: list view -----------------------------------------------------------------------
  const optionElements = characters.map((character, index) => {
    const playable = classById.get(character.classId);
    const option = el(
      'li',
      {
        className: 'lobby-list__option',
        attrs: { role: 'option', id: `lobby-character-${index}`, 'aria-selected': 'false' },
      },
      swatch(playable?.color ?? ''),
      el(
        'span',
        { className: 'lobby-list__info' },
        el('strong', { className: 'lobby-list__name', text: character.name }),
        el(
          'span',
          { className: 'lobby-list__meta' },
          el('span', { text: playable ? t(playable.nameKey) : character.classId }),
          el('span', { text: t('ui.characters.level', { level: character.level }) }),
        ),
      ),
    );
    option.tabIndex = -1;
    option.addEventListener('click', () => select(index, true));
    option.addEventListener('dblclick', () => enterSelected());
    return option;
  });
  const list = el(
    'ul',
    { className: 'lobby-list', attrs: { role: 'listbox', 'aria-label': t('ui.lobby.list_label') } },
    ...optionElements,
  );

  const enterButton = button(
    t('ui.characters.enter'),
    () => enterSelected(),
    'button button--primary lobby__enter',
  );
  enterButton.setAttribute('data-autofocus', '');
  const newButton = canCreate
    ? button(t('ui.lobby.new_character'), () => setCreating(true), 'button lobby__new')
    : null;
  const listView = el(
    'div',
    { className: 'lobby__view lobby__view--list' },
    list,
    el('div', { className: 'lobby__actions' }, enterButton, newButton),
  );

  listView.addEventListener('keydown', (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    const onOption = target?.getAttribute('role') === 'option';
    const action = listKeyAction(event.key, onOption);
    if (!action) return;
    event.preventDefault();
    if (action.kind === 'enter') {
      enterSelected();
      return;
    }
    select(applyListKey(action, selected, characters.length), onOption);
  });

  function select(index: number, focus: boolean): void {
    const character = characters[index];
    if (!character) return;
    selected = index;
    selectionHint.id = character.id;
    optionElements.forEach((option, i) => {
      const isSelected = i === index;
      option.setAttribute('aria-selected', String(isSelected));
      option.tabIndex = isSelected ? 0 : -1;
    });
    const option = optionElements[index];
    if (focus) option?.focus();
    option?.scrollIntoView({ block: 'nearest' });
    if (!creating) showCaption(captionForCharacter(character, meta.classes), character.appearance);
  }

  function enterSelected(): void {
    const character = characters[selected];
    if (!character || creating) return;
    selectionHint.id = character.id;
    options.enter(character);
  }

  // --- left: create view ---------------------------------------------------------------------
  const form = canCreate
    ? createForm(t, meta, {
        create: (name, classId, appearance) => {
          selectionHint.createdName = name;
          return options.create(
            name,
            classId,
            Object.keys(appearance).length > 0 ? appearance : undefined,
          );
        },
        withHeading: true,
        onLookChange: (classId, appearance) => {
          if (creating || view === 'create_only') {
            showCaption(captionForNewCharacter(classId, meta.classes), appearance);
          }
        },
        cancel: characters.length > 0 ? () => setCreating(false) : null,
      })
    : null;
  const createView = form
    ? el(
        'div',
        { className: 'lobby__view lobby__view--create' },
        characters.length === 0
          ? el('p', { className: 'panel__muted', text: t('ui.characters.empty') })
          : null,
        form.element,
      )
    : null;
  createView?.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || view !== 'create') return;
    event.preventDefault();
    setCreating(false);
  });

  function render(): void {
    view = lobbyView(characters.length, options.maxCharacters, creating);
    listView.hidden = view !== 'list';
    if (createView) createView.hidden = view === 'list';
    if (view === 'list') {
      const character = characters[selected];
      if (character)
        showCaption(captionForCharacter(character, meta.classes), character.appearance);
    } else {
      showCaption(
        captionForNewCharacter(form?.selectedClass() ?? null, meta.classes),
        form?.appearance() ?? null,
      );
    }
  }

  function setCreating(next: boolean): void {
    if (next === creating || (next && !form)) return;
    creating = next;
    render();
    if (creating) form?.focus();
    else (optionElements[selected] ?? enterButton).focus();
  }

  // --- assemble ------------------------------------------------------------------------------
  const header = el(
    'header',
    { className: 'lobby__header' },
    el('h1', { className: 'panel__title', text: t('ui.lobby.title') }),
    options.accountEmail
      ? el('p', {
          className: 'lobby__account panel__muted',
          text: t('ui.lobby.account', { email: options.accountEmail }),
        })
      : null,
    el('p', {
      className: 'lobby__slots panel__muted',
      text: t('ui.lobby.slots', slotParams(characters.length, options.maxCharacters)),
    }),
  );
  const footer = el(
    'footer',
    { className: 'lobby__footer' },
    options.backToTitle
      ? button(t('ui.lobby.back_to_title'), options.backToTitle, 'button button--ghost')
      : null,
    button(t('ui.auth.logout'), options.logout, 'button button--ghost'),
  );

  const panel = el(
    'div',
    { className: 'panel lobby__panel' },
    header,
    options.maintenanceNote ?? null,
    notice,
    characters.length > 0 ? listView : null,
    createView,
    footer,
  );

  if (selected >= 0) select(selected, false);
  render();

  const element = el('section', { className: 'screen screen--lobby' }, panel, stage);
  return {
    element,
    destroy() {
      preview?.dispose();
    },
  };
}

interface CreateFormOptions {
  /** `appearance` = the full selection of the picker (empty without a catalog). */
  create: (name: string, classId: string, appearance: Appearance) => Promise<void>;
  withHeading: boolean;
  /** The class or the appearance changed (the preview follows it). */
  onLookChange: (classId: string, appearance: Appearance) => void;
  /** "Zrušit" back to the list (null when there is no list to go back to). */
  cancel: (() => void) | null;
}

interface CreateForm {
  element: HTMLFormElement;
  selectedClass(): string | null;
  /** Current appearance selection. */
  appearance(): Appearance;
  focus(): void;
}

function createForm(t: Translate, meta: MetaResponse, options: CreateFormOptions): CreateForm {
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
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      // Resets the look to the class defaults; the panel reports it through onChange.
      if (appearance) appearance.setClass(playable.id);
      else options.onLookChange(playable.id, {});
    });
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

  const firstClass = meta.classes[0]?.id ?? null;
  const appearance =
    firstClass === null
      ? null
      : createAppearancePanel({
          t,
          meta,
          classId: firstClass,
          onChange: (selection) => {
            const classId = selectedClass();
            if (classId) options.onLookChange(classId, selection);
          },
        });

  const formError = errorBox();
  const submit = el('button', {
    className: 'button button--primary',
    text: t('ui.characters.create'),
    attrs: { type: 'submit' },
  });
  const cancel = options.cancel
    ? button(t('ui.lobby.cancel_create'), options.cancel, 'button button--ghost')
    : null;
  const form = el(
    'form',
    { className: 'form', attrs: { novalidate: '' } },
    options.withHeading
      ? el('h2', { className: 'panel__heading', text: t('ui.characters.title_create') })
      : null,
    name.wrapper,
    hint,
    nameError,
    classFieldset,
    appearance?.element,
    formError,
    el('div', { className: 'lobby__form-actions' }, submit, cancel),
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
    options
      .create(result.name, result.classId, appearance?.selection() ?? {})
      .catch((failure: unknown) => showError(formError, t, errorOf(failure)))
      .finally(() => {
        busy = false;
        submit.disabled = false;
      });
  });

  return {
    element: form,
    selectedClass,
    appearance: () => appearance?.selection() ?? {},
    focus: () => name.input.focus(),
  };
}
