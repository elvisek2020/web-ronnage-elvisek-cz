import type { ItemCatalog } from '@ronnage/content-schema';
import type { CharacterSummary, MetaResponse } from '@ronnage/protocol';
import type { MessageParams, Translate } from '../../i18n/translator';
import { createCharacterPreview, type CharacterPreview } from '../../render/character-preview';
import { qualityProfile, type SettingsStore } from '../../settings';
import { el, errorBox, showError, type Screen } from '../dom';
import type { FormError } from '../forms';
import { icon } from '../icons';
import { createCreateView, type CreateView } from '../lobby/create-view';
import { createSelectView, type SelectView } from '../lobby/select-view';
import {
  canCreateCharacter,
  canDeleteCharacter,
  characterSubjectOf,
  initialSelection,
  lobbyScreenOf,
  lobbyView,
  newCharacterSubject,
  slotParams,
  type LobbySelectionHint,
  type LobbyView,
} from '../lobby-model';
import type { OverlayHandle, OverlayHost } from '../overlay';
import { openDeleteCharacterDialog } from './delete-character-dialog';

export interface CharactersScreenOptions {
  t: Translate;
  meta: MetaResponse;
  characters: readonly CharacterSummary[];
  maxCharacters: number;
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
   * is gone from the lobby; signing out is on the title screen).
   */
  backToTitle?: () => void;
  /**
   * M4.4: graphics of the 3D preview (default: the best). M6.5: `hideHead` = no helmets and hoods, also when the settings
   * of the account come only after the screen.
   */
  settings?: Pick<SettingsStore, 'get' | 'subscribe'>;
  /** M6.5: the figures wear what the characters have on them. */
  items?: ItemCatalog | null;
  /** M6.5: this character stands on the platform now: the app fetches its world and its clothes. */
  onShown?: (character: CharacterSummary) => void;
  /** P1.2: the app's maintenance note (ui/maintenance-note.ts), shown over the top of the stage. */
  maintenanceNote?: HTMLElement | null;
  /**
   * G1 (docs/modules/client-guest.md): `register` = the lobby of a guest: his one character and the way to an account. `back` = nobody is
   * signed in yet: the creation without a name (`create` gets `''`), and the way back to „Jak chceš hrát?“.
   */
  guest?: { register: () => void } | { back: () => void };
}

/**
 * Selection memory for the page lifetime (nothing is persisted): what the player chose here stays
 * chosen, a just created character is selected once it is listed. A fresh page starts with the
 * character played last (`initialSelection`).
 */
const selectionHint: LobbySelectionHint = { id: null, createdName: null };

/** M4.14: the line "drag to turn" leaves the platform after this long, or after the first drag. */
const ROTATE_HINT_MS = 6000;

/**
 * Lobby (M4.4 §3.4, M4.14 docs/milestones/M4.14.md §5): two visibly different screens around one live
 * figure. `data-view="select"` (`lobby/select-view.ts`): character cards on the left, the figure on
 * the rune platform, one primary button under it. `data-view="create"` (`lobby/create-view.ts`):
 * class, look and name in numbered areas around the figure; shown directly on an account without
 * characters. This file owns what both share: the header, the notices over the top of the stage, the
 * single WebGL preview (created once per visit, it only gets another subject), the quiet way back in
 * the bottom left corner and the delete dialog (M4.11). The lobby art behind it is drawn by the HUD;
 * lobby.css moves it with the view so that its platform sits under the figure.
 */
export function createCharactersScreen(options: CharactersScreenOptions): Screen {
  const { t, meta, characters } = options;
  const classById = new Map(meta.classes.map((playable) => [playable.id, playable]));
  // M4.11: the delete action needs the app's request and the overlay host for the dialog.
  const { guest } = options;
  const deleteAvailable = Boolean(options.deleteCharacter && options.overlays && !guest);
  /** G1: the way back from the creation of a guest, null = an ordinary lobby. */
  const leaveGuest = guest && 'back' in guest ? guest.back : null;
  let deleteDialog: OverlayHandle | null = null;
  let creating = false;
  /** A create request runs: its answer belongs to the form, so nobody leaves it (like the dialog). */
  let creatingBusy = false;
  const currentView = (): LobbyView =>
    lobbyView(characters.length, options.maxCharacters, creating);

  const initial = initialSelection(characters, selectionHint);
  selectionHint.createdName = null;

  // --- stage: the figure ---------------------------------------------------------------------
  const previewBox = el('div', { className: 'lobby__preview' });
  const rotateHint = el('p', { className: 'lobby__hint', text: t('ui.appearance.rotate_hint') });
  const stage = el('div', { className: 'lobby__stage' }, previewBox, rotateHint);
  const quality = options.settings && qualityProfile(options.settings.get().graphics.quality);
  const preview: CharacterPreview | null = createCharacterPreview({
    container: previewBox,
    label: t('ui.lobby.preview_new'),
    framing: 'lobby',
    ...(quality ? { pixelRatioCap: quality.pixelRatioCap, models: quality.models } : {}),
  });
  if (!preview) {
    rotateHint.hidden = true;
    previewBox.classList.add('lobby__preview--unavailable');
    previewBox.append(
      el('p', { className: 'lobby__preview-note', text: t('ui.lobby.preview_unavailable') }),
    );
  }

  // The hint shows once per visit: it covers the runes of the platform.
  const hideRotateHint = () => rotateHint.classList.add('lobby__hint--gone');
  const rotateHintTimer = window.setTimeout(hideRotateHint, ROTATE_HINT_MS);
  previewBox.addEventListener('pointerdown', () => {
    window.addEventListener('pointerup', hideRotateHint, { once: true });
  });

  /** The figure of the current view: the selected character, or the look being created. */
  let headHidden = options.settings?.get().interface.hideHead === true;
  const showFigure = (): void => {
    if (currentView() === 'list') {
      const character = characters[selectView?.selected ?? -1];
      if (!character) return;
      preview?.setLabel(t('ui.lobby.preview_label', { name: character.name }));
      preview?.show(characterSubjectOf(character, meta.classes, options.items ?? null, headHidden));
      options.onShown?.(character);
      return;
    }
    const classId = createView?.selectedClass() ?? null;
    preview?.setLabel(t('ui.lobby.preview_new'));
    preview?.show(
      classId === null
        ? null
        : newCharacterSubject(classId, meta.classes, createView?.appearance()),
    );
  };

  // --- the two views ---------------------------------------------------------------------------
  const selectView: SelectView | null =
    characters.length > 0
      ? createSelectView({
          t,
          meta,
          characters,
          maxCharacters: options.maxCharacters,
          deleteAvailable,
          register: guest && 'register' in guest ? guest.register : null,
          selected: initial,
          onSelect: (index) => {
            selectionHint.id = characters[index]?.id ?? null;
            preview?.faceFront();
            showFigure();
          },
          onEnter: enterSelected,
          onCreate: () => setCreating(true),
          onDelete: openDelete,
        })
      : null;
  const createView: CreateView | null = canCreateCharacter(characters.length, options.maxCharacters)
    ? createCreateView({
        t,
        meta,
        autofocus: selectView === null,
        guest: leaveGuest !== null,
        create: (name, classId, appearance) => {
          if (name !== '') selectionHint.createdName = name;
          return options.create(
            name,
            classId,
            Object.keys(appearance).length > 0 ? appearance : undefined,
          );
        },
        onLookChange: showFigure,
        onBusy: (busy) => {
          creatingBusy = busy;
          backButton.disabled = busy;
        },
      })
    : null;

  /** M4.11: opens the typed-name confirmation for the selected character. */
  function openDelete(): void {
    const character = characters[selectView?.selected ?? -1];
    const remove = options.deleteCharacter;
    const overlays = options.overlays;
    if (!character || !remove || !overlays) return;
    if (!canDeleteCharacter(currentView(), selectView?.selected ?? -1, deleteAvailable)) return;
    if (deleteDialog && !deleteDialog.closed) return;
    const playable = classById.get(character.classId);
    deleteDialog = openDeleteCharacterDialog({
      t,
      overlays,
      character,
      classLabel: playable ? t(playable.nameKey) : character.classId,
      confirm: (confirmName) => remove(character, confirmName),
      onClosed: () => {
        deleteDialog = null;
        // Back to the card the dialog was about (the overlay's own focus return would pick the
        // trash button, which only shows the selection).
        selectView?.focusSelected();
      },
    });
  }

  function enterSelected(): void {
    const character = characters[selectView?.selected ?? -1];
    if (!character || currentView() !== 'list') return;
    selectionHint.id = character.id;
    options.enter(character);
  }

  // --- header, notices, way back ---------------------------------------------------------------
  const title = el('h1', { className: 'panel__title lobby__title' });
  const slots = el('p', {
    className: 'lobby__slots',
    text: t('ui.lobby.slots', slotParams(characters.length, options.maxCharacters)),
  });
  const header = el(
    'header',
    { className: 'lobby__header' },
    title,
    slots,
    characters.length === 0 && !leaveGuest
      ? el('p', { className: 'lobby__empty', text: t('ui.characters.empty') })
      : null,
  );

  const notice = errorBox('panel__alert');
  showError(notice, t, options.notice ?? null);
  // M4.11: polite success line (e.g. "Postava Lada je smazaná."). The live region exists before
  // its text arrives, so screen readers announce it once the screen is mounted.
  const status = el('p', { className: 'lobby__status', attrs: { role: 'status' } });
  const statusMessage = options.statusMessage ?? null;
  status.hidden = !statusMessage;
  const statusTimer = statusMessage
    ? window.setTimeout(() => {
        status.textContent = t(statusMessage.key, statusMessage.params);
      }, 0)
    : null;
  const notices = el(
    'div',
    { className: 'lobby__notices' },
    options.maintenanceNote ?? null,
    status,
    notice,
  );

  const wayBack = (label: string, testId: string, onClick: () => void) => {
    const way = el(
      'button',
      { className: 'button lobby__way-back', attrs: { type: 'button', 'data-testid': testId } },
      icon('back'),
      el('span', { text: label }),
    );
    way.addEventListener('click', onClick);
    return way;
  };
  const goBack = leaveGuest ?? (() => setCreating(false));
  const backButton = wayBack(t('ui.lobby_create.back'), 'lobby-back', goBack);
  const menuButton = options.backToTitle
    ? wayBack(t('ui.lobby.back_to_title'), 'lobby-title', options.backToTitle)
    : null;
  const footer = el('footer', { className: 'lobby__footer' }, backButton, menuButton);

  function render(): void {
    const view = currentView();
    const which = lobbyScreenOf(view);
    element.dataset.view = which;
    title.textContent = t(
      leaveGuest
        ? 'ui.guest.create_title'
        : which === 'create'
          ? 'ui.characters.title_create'
          : 'ui.lobby.title',
    );
    if (selectView) selectView.element.hidden = which !== 'select';
    if (createView) createView.element.hidden = which !== 'create';
    // One way back: to the cards when there are some, else to the title screen.
    backButton.hidden = view !== 'create' && !leaveGuest;
    if (menuButton) menuButton.hidden = view === 'create';
    slots.hidden = view === 'create_only' || guest !== undefined;
    showFigure();
  }

  function setCreating(next: boolean): void {
    if (creatingBusy || next === creating || (next && !createView)) return;
    creating = next;
    if (creating) {
      // These lines are about the cards; on the creation screen they would only cover the figure.
      status.hidden = true;
      notice.hidden = true;
    }
    render();
    preview?.faceFront(true);
    frame.scrollTop = 0;
    if (creating) {
      createView?.focus();
    } else {
      selectView?.refresh();
      selectView?.focusNew();
    }
  }

  // DOM order = tab order: list, trash, new character, enter | class, look, name; then the way back.
  const frame = el(
    'div',
    { className: 'lobby' },
    header,
    notices,
    stage,
    selectView?.element,
    createView?.element,
    footer,
  );
  const element = el('section', { className: 'screen screen--lobby' }, frame);
  // On the window: after a click on the figure or the background nothing in the lobby has the focus.
  // A dialog above consumes Esc before (`bindEscapeKey` listens in the capture phase).
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.repeat || event.defaultPrevented) return;
    if (!element.isConnected || (currentView() !== 'create' && !leaveGuest)) return;
    event.preventDefault();
    if (!creatingBusy) goBack();
  };
  window.addEventListener('keydown', onKeyDown);
  const unsubscribe = options.settings?.subscribe((next) => {
    if (next.interface.hideHead === headHidden) return;
    headHidden = next.interface.hideHead;
    showFigure();
  });
  render();
  // The focus of a new guest is on the button at the end; where the page scrolls it still begins with the figure.
  if (leaveGuest) queueMicrotask(() => (frame.scrollTop = 0));

  return {
    element,
    destroy() {
      unsubscribe?.();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerup', hideRotateHint);
      window.clearTimeout(rotateHintTimer);
      if (statusTimer !== null) window.clearTimeout(statusTimer);
      selectView?.destroy();
      deleteDialog?.close();
      preview?.dispose();
    },
  };
}
