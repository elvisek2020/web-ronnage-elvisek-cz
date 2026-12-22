/**
 * DOM-free logic of the lobby / character select (M4.4 §3.4): which view is shown, the selected
 * character, list keyboard handling, slot text params and the preview subject. Unit-tested; the
 * screen (`screens/characters-screen.ts`) only wires it to the DOM.
 */
import { confirmNameMatches, type CharacterSummary, type PlayableClass } from '@ronnage/protocol';
import { safeColor } from '../util/color';

/** `list`: characters + actions; `create`: the form with "Zrušit"; `create_only`: no characters. */
export type LobbyView = 'list' | 'create' | 'create_only';

/** Whether another character fits on the account. */
export function canCreateCharacter(count: number, maxCharacters: number): boolean {
  return count < maxCharacters;
}

/** The view for the current state (`creating` = the player clicked "Nová postava"). */
export function lobbyView(count: number, maxCharacters: number, creating: boolean): LobbyView {
  if (count <= 0) return 'create_only';
  return creating && canCreateCharacter(count, maxCharacters) ? 'create' : 'list';
}

/** Params of `ui.lobby.slots` (M4.9: "Postavy: 2 / 3"). */
export function slotParams(count: number, maxCharacters: number): { count: number; max: number } {
  return { count, max: maxCharacters };
}

/**
 * M4.9 (docs/milestones/M4.9.md §5.7): what the list view offers below the characters: the
 * "Nová postava" button while another character fits, else the muted `ui.lobby.slots_full` note.
 * M4.11 (docs/milestones/M4.11.md §9.3): with deletion available (`canDelete`) the full note also
 * carries `ui.character_delete.slots_full_hint` ("Pro novou postavu nejdřív některou smaž.").
 */
export function lobbyCreateEntry(
  count: number,
  maxCharacters: number,
  canDelete = false,
):
  | { kind: 'new'; labelKey: 'ui.lobby.new_character' }
  | {
      kind: 'full';
      noteKey: 'ui.lobby.slots_full';
      hintKey?: 'ui.character_delete.slots_full_hint';
    } {
  if (canCreateCharacter(count, maxCharacters)) {
    return { kind: 'new', labelKey: 'ui.lobby.new_character' };
  }
  return canDelete
    ? {
        kind: 'full',
        noteKey: 'ui.lobby.slots_full',
        hintKey: 'ui.character_delete.slots_full_hint',
      }
    : { kind: 'full', noteKey: 'ui.lobby.slots_full' };
}

/**
 * M4.11: whether "Smazat postavu" is offered: only in the list view (hidden while the create form
 * is open and when the account has no character), with a selected character and when the app
 * wired the delete action (`available`).
 */
export function canDeleteCharacter(view: LobbyView, selected: number, available: boolean): boolean {
  return available && view === 'list' && selected >= 0;
}

/** M4.11: state of the delete confirmation dialog for the typed text (DOM-free). */
export interface DeleteDialogState {
  /** "Smazat natrvalo" is enabled (the typed name matches and no request is running). */
  confirmEnabled: boolean;
  /** Show `ui.character_delete.mismatch` (something typed that does not match yet). */
  showMismatch: boolean;
}

/**
 * M4.11: the confirm button stays disabled until `confirmNameMatches(typed, name)` (the same rule
 * as the server: NFC, trimmed, case- and diacritics-sensitive); the mismatch hint appears only
 * once the player typed something (whitespace alone counts as nothing).
 */
export function deleteDialogState(
  typed: string,
  name: string,
  pending: boolean,
): DeleteDialogState {
  const matches = confirmNameMatches(typed, name);
  return {
    confirmEnabled: matches && !pending,
    showMismatch: !matches && typed.trim() !== '',
  };
}

/**
 * M4.11 round 3: what the one message line of the delete dialog says (the line always holds its
 * height, so the dialog never jumps): `rule` = the neutral reminder that case and diacritics
 * count (also while typing), `mismatch` = the warning, only after the player left the field or
 * pressed Enter with a name that does not match (`committed`), `ready` = the name matches,
 * `none` = a request is running.
 */
export type DeleteDialogHint = 'rule' | 'mismatch' | 'ready' | 'none';

export function deleteDialogHint(
  typed: string,
  name: string,
  pending: boolean,
  committed: boolean,
): DeleteDialogHint {
  if (pending) return 'none';
  if (confirmNameMatches(typed, name)) return 'ready';
  return committed && typed.trim() !== '' ? 'mismatch' : 'rule';
}

/** i18n key of a hint (null = the line stays empty). */
export const DELETE_DIALOG_HINT_KEYS: Readonly<Record<DeleteDialogHint, string | null>> = {
  rule: 'ui.character_delete.rule',
  mismatch: 'ui.character_delete.mismatch',
  ready: 'ui.character_delete.ready',
  none: null,
};

/** What the lobby remembers between screens (page lifetime only, nothing is stored). */
export interface LobbySelectionHint {
  /** Last selected character (coming back from the world selects it again). */
  id?: string | null;
  /** Name of a character just created (it gets selected once it is in the list). */
  createdName?: string | null;
}

/**
 * Index of the initially selected character: a just created one (by name, case-insensitive),
 * else the last selected one (by id), else the first; -1 when the list is empty.
 */
export function initialSelection(
  characters: readonly CharacterSummary[],
  hint: LobbySelectionHint | null = null,
): number {
  if (characters.length === 0) return -1;
  const created = hint?.createdName?.toLocaleLowerCase('cs');
  if (created) {
    const index = characters.findIndex((c) => c.name.toLocaleLowerCase('cs') === created);
    if (index >= 0) return index;
  }
  if (hint?.id) {
    const index = characters.findIndex((c) => c.id === hint.id);
    if (index >= 0) return index;
  }
  return 0;
}

/** Moves a selection by `delta` with wrap-around; -1 for an empty list. */
export function wrapIndex(current: number, delta: number, count: number): number {
  if (count <= 0) return -1;
  const base = Number.isInteger(current) && current >= 0 && current < count ? current : 0;
  const step = Number.isInteger(delta) ? delta : 0;
  return (((base + step) % count) + count) % count;
}

export type ListKeyAction =
  | { kind: 'move'; delta: number }
  | { kind: 'first' }
  | { kind: 'last' }
  | { kind: 'enter' }
  | { kind: 'delete' };

/**
 * Keyboard action of the character list. `onOption` = focus is on a list option (Home/End and
 * Enter only act there; elsewhere, e.g. on "Vstoupit do světa", the arrows still change the
 * selection and Enter is the button's own). M4.11: `Delete` on an option opens the delete
 * confirmation of that character (the screen ignores it when deletion is unavailable).
 */
export function listKeyAction(key: string, onOption: boolean): ListKeyAction | null {
  switch (key) {
    case 'ArrowUp':
      return { kind: 'move', delta: -1 };
    case 'ArrowDown':
      return { kind: 'move', delta: 1 };
    case 'Home':
      return onOption ? { kind: 'first' } : null;
    case 'End':
      return onOption ? { kind: 'last' } : null;
    case 'Enter':
      return onOption ? { kind: 'enter' } : null;
    case 'Delete':
      return onOption ? { kind: 'delete' } : null;
    default:
      return null;
  }
}

/** Applies a move/first/last action; returns the new index (unchanged for `enter`/`delete`). */
export function applyListKey(action: ListKeyAction, current: number, count: number): number {
  switch (action.kind) {
    case 'move':
      return wrapIndex(current, action.delta, count);
    case 'first':
      return count > 0 ? 0 : -1;
    case 'last':
      return count - 1;
    case 'enter':
    case 'delete':
      return current;
  }
}

/** What the 3D preview shows: class, class colour and (M4.3) the appearance. */
export interface PreviewSubject {
  classId: string;
  color: string;
  /** `slot -> option`; absent = the class defaults (also for an empty map from an old server). */
  appearance?: Readonly<Record<string, string>>;
}

/** What the 3D preview shows for a class id (unknown class → neutral colour). */
export function previewSubjectOf(
  classId: string,
  classes: readonly PlayableClass[],
  appearance?: Readonly<Record<string, string>> | null,
): PreviewSubject {
  const playable = classes.find((c) => c.id === classId);
  const subject: PreviewSubject = { classId, color: safeColor(playable?.color) };
  if (appearance && Object.keys(appearance).length > 0) subject.appearance = { ...appearance };
  return subject;
}

/** Caption under the preview: i18n keys + params, no DOM. */
export interface PreviewCaption {
  /** Character name, or null for a new character (`ui.lobby.preview_new`). */
  name: string | null;
  /** Class name i18n key (or null for an unknown class: show the raw id). */
  classNameKey: string | null;
  classId: string;
  /** Level (null for a new character). */
  level: number | null;
}

export function captionForCharacter(
  character: CharacterSummary,
  classes: readonly PlayableClass[],
): PreviewCaption {
  const playable = classes.find((c) => c.id === character.classId);
  return {
    name: character.name,
    classNameKey: playable?.nameKey ?? null,
    classId: character.classId,
    level: character.level,
  };
}

export function captionForNewCharacter(
  classId: string | null,
  classes: readonly PlayableClass[],
): PreviewCaption {
  const playable = classId === null ? undefined : classes.find((c) => c.id === classId);
  return {
    name: null,
    classNameKey: playable?.nameKey ?? null,
    classId: classId ?? '',
    level: null,
  };
}
