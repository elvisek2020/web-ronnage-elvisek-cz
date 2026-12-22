import type { CharacterSummary, MetaResponse } from '@ronnage/protocol';
import type { Appearance } from '@ronnage/shared';
import type { MessageParams, Translate } from '../../i18n/translator';
import { createCharacterPreview, type CharacterPreview } from '../../render/character-preview';
import { safeColor } from '../../util/color';
import { createAppearancePanel } from '../appearance-panel';
import { button, el, errorBox, field, showError, type Screen } from '../dom';
import { icon } from '../icons';
import type { OverlayHandle, OverlayHost } from '../overlay';
import { errorOf, nameRulesOf, validateCharacterForm, type FormError } from '../forms';
import {
  applyListKey,
  canCreateCharacter,
  canDeleteCharacter,
  captionForCharacter,
  captionForNewCharacter,
  initialSelection,
  listKeyAction,
  lobbyCreateEntry,
  lobbyView,
  previewSubjectOf,
  slotParams,
  type LobbySelectionHint,
  type LobbyView,
  type PreviewCaption,
} from '../lobby-model';
import { openDeleteCharacterDialog } from './delete-character-dialog';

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
  /**
   * M4.11 (ADR 0042, docs/milestones/M4.11.md §8): deletes the character after the player typed
   * its name in the confirmation dialog. Resolves once the server answered 204 (the app then
   * reloads the lobby); rejects with an `ApiError` the dialog shows. Absent = no delete action.
   */
  deleteCharacter?: (character: CharacterSummary, confirmName: string) => Promise<void>;
  /** M4.11: overlay host of the HUD for the delete confirmation dialog (focus trap, Esc). */
  overlays?: OverlayHost;
  /** M4.11: polite success line when the screen opens (e.g. `ui.character_delete.done {name}`). */
  statusMessage?: { key: string; params?: MessageParams } | null;
  /** Shown when the screen opens (e.g. a rejected join). */
  notice?: FormError | null;
  /**
   * M4.4: "Hlavní nabídka" – back to the title screen. M4.9: the only footer button ("Odhlásit se"
   * is gone from the lobby; logout stays in the title menu and the game menu).
   */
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
 * double-click to enter) with "Vstoupit do světa" and "Nová postava" (swaps in the create form;
 * M4.9: up to `maxCharacters` = 3, at the maximum a muted note instead),
 * the right side shows a live 3D preview of the selected character – or of the class and
 * appearance chosen in the create form (M4.3: one row per appearance slot, "Náhodně", "Výchozí
 * vzhled"; a class change resets the look to that class's defaults). Without characters the
 * create form is shown directly. The screen itself is
 * transparent; the lobby art backdrop is drawn behind it by the HUD.
 * M4.11 (docs/milestones/M4.11.md §9.3): the selected row shows a trash button ("Smazat postavu
 * Lada"; also `Delete` on a focused option) that opens the typed-name confirmation
 * (`delete-character-dialog.ts`); a full account's note then says to delete one first. The button
 * is not inside the listbox option (a button in an option breaks the listbox pattern): it is the
 * list wrapper's sibling of the list, placed over the selected row's right end (`--row-top`).
 */
export function createCharactersScreen(options: CharactersScreenOptions): Screen {
  const { t, meta, characters } = options;
  const classById = new Map(meta.classes.map((playable) => [playable.id, playable]));
  const canCreate = canCreateCharacter(characters.length, options.maxCharacters);
  // M4.11: the delete action needs the app's request and the overlay host for the dialog.
  const deleteAvailable = Boolean(options.deleteCharacter && options.overlays);
  let deleteDialog: OverlayHandle | null = null;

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
        el('strong', {
          className: 'lobby-list__name',
          text: character.name,
          attrs: { id: `lobby-character-${index}-name` },
        }),
        el(
          'span',
          { className: 'lobby-list__meta' },
          el('span', { text: playable ? t(playable.nameKey) : character.classId }),
          el('span', { text: t('ui.characters.level', { level: character.level }) }),
        ),
      ),
      // M4.11 round 3: a faint trash mark on every row (only a picture: the real button is the
      // list's sibling and moves over the selected or hovered row, where the mark hides).
      deleteAvailable
        ? el(
            'span',
            { className: 'lobby-list__row-trash', attrs: { 'aria-hidden': 'true' } },
            icon('trash', 'icon lobby-list__delete-icon'),
          )
        : null,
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
  // M4.9: "Nová postava" while the account has a free slot, else a muted note.
  const createEntry = lobbyCreateEntry(characters.length, options.maxCharacters, deleteAvailable);
  const newButton =
    createEntry.kind === 'new'
      ? button(t(createEntry.labelKey), () => setCreating(true), 'button lobby__new')
      : el(
          'p',
          { className: 'lobby__full panel__muted' },
          el('span', { text: t(createEntry.noteKey) }),
          // Round 2 polish: a space between the two sentences, so `textContent` (and a screen
          // reader) reads "… nejde. Pro …", not one run-on word.
          createEntry.hintKey ? document.createTextNode(' ') : null,
          createEntry.hintKey
            ? el('span', { className: 'lobby__full-hint', text: t(createEntry.hintKey) })
            : null,
        );
  // M4.11: a button inside a listbox option would break the listbox pattern, so the per-row
  // trash button lives next to the list and is moved over the selected row (`placeDelete`).
  // Round 2 polish: the accessible name is the label, the game's own tooltip ("Smazat postavu",
  // CSS on hover and keyboard focus, no native `title`) makes the bare icon discoverable, and the
  // button follows the pointer over the rows (`hoverRow`): a click then selects that row first.
  const deleteLabel = el('span', { className: 'lobby-list__delete-label' });
  const deleteTip = el('span', {
    className: 'lobby-list__delete-tip',
    text: t('ui.character_delete.action'),
    attrs: { 'aria-hidden': 'true' },
  });
  const deleteButton = el(
    'button',
    {
      className: 'lobby-list__delete',
      attrs: { type: 'button', 'data-testid': 'lobby-delete' },
    },
    icon('trash', 'icon lobby-list__delete-icon'),
    deleteLabel,
    deleteTip,
  );
  /** The row under the pointer (null = the button sits on the selected row). */
  let hoverRow: number | null = null;
  deleteButton.addEventListener('click', () => {
    if (hoverRow !== null && hoverRow !== selected) select(hoverRow, false);
    hoverRow = null;
    openDelete();
  });
  deleteButton.hidden = true;
  const listWrap = el(
    'div',
    { className: 'lobby-list-wrap' },
    list,
    deleteAvailable ? deleteButton : null,
  );
  /** Moves the trash button to the right end of the selected row (offsets from the wrapper). */
  const placeDelete = () => {
    const row = hoverRow ?? selected;
    const option = optionElements[row];
    if (!option || !option.isConnected) return;
    const top = option.offsetTop + option.offsetHeight / 2;
    deleteButton.style.setProperty('--row-top', `${Math.round(top)}px`);
    deleteButton.classList.toggle('lobby-list__delete--hover', row !== selected);
    optionElements.forEach((each, index) =>
      each.classList.toggle(
        'lobby-list__option--delete-here',
        index === row && !deleteButton.hidden,
      ),
    );
    const character = characters[row];
    if (character) {
      deleteLabel.textContent = t('ui.character_delete.row_action', { name: character.name });
    }
  };
  optionElements.forEach((option, index) => {
    option.addEventListener('pointerenter', () => {
      hoverRow = index;
      placeDelete();
    });
  });
  listWrap.addEventListener('pointerleave', () => {
    if (hoverRow === null) return;
    hoverRow = null;
    placeDelete();
  });
  const listObserver =
    typeof ResizeObserver === 'function' ? new ResizeObserver(() => placeDelete()) : null;
  listObserver?.observe(list);
  const listView = el(
    'div',
    { className: 'lobby__view lobby__view--list' },
    listWrap,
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
    if (action.kind === 'delete') {
      openDelete();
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
    placeDelete();
    if (!creating) showCaption(captionForCharacter(character, meta.classes), character.appearance);
  }

  /** M4.11: opens the typed-name confirmation for the selected character. */
  function openDelete(): void {
    const character = characters[selected];
    const remove = options.deleteCharacter;
    const overlays = options.overlays;
    if (!character || !remove || !overlays || creating) return;
    if (deleteDialog && !deleteDialog.closed) return;
    const playable = classById.get(character.classId);
    const index = selected;
    deleteDialog = openDeleteCharacterDialog({
      t,
      overlays,
      character,
      classLabel: playable ? t(playable.nameKey) : character.classId,
      confirm: (confirmName) => remove(character, confirmName),
      onClosed: () => {
        deleteDialog = null;
        // Back to the row the dialog was about (the overlay's own focus return would pick the
        // trash button, which only shows the selection).
        const option = optionElements[index];
        if (option?.isConnected) option.focus();
      },
    });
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
    deleteButton.hidden = !canDeleteCharacter(view, selected, deleteAvailable);
    placeDelete();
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
  // M4.11: polite success line (e.g. "Postava Lada je smazaná."). The live region exists before
  // its text arrives, so screen readers announce it once the screen is mounted.
  const status = el('p', { className: 'lobby__status', attrs: { role: 'status' } });
  status.hidden = !options.statusMessage;
  const statusMessage = options.statusMessage ?? null;
  const statusTimer = statusMessage
    ? window.setTimeout(() => {
        status.textContent = t(statusMessage.key, statusMessage.params);
      }, 0)
    : null;
  const footer = el(
    'footer',
    { className: 'lobby__footer' },
    options.backToTitle
      ? button(t('ui.lobby.back_to_title'), options.backToTitle, 'button button--ghost')
      : null,
  );

  const panel = el(
    'div',
    { className: 'panel lobby__panel' },
    header,
    options.maintenanceNote ?? null,
    status,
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
      if (statusTimer !== null) window.clearTimeout(statusTimer);
      listObserver?.disconnect();
      deleteDialog?.close();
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
