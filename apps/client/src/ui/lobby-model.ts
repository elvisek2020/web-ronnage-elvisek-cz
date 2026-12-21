/**
 * DOM-free logic of the lobby / character select (M4.4 §3.4): which view is shown, the selected
 * character, list keyboard handling, slot text params and the preview subject. Unit-tested; the
 * screen (`screens/characters-screen.ts`) only wires it to the DOM.
 */
import type { CharacterSummary, PlayableClass } from '@ronnage/protocol';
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

/** Params of `ui.lobby.slots` ("2 postavy z 7"). */
export function slotParams(count: number, maxCharacters: number): { count: number; max: number } {
  return { count, max: maxCharacters };
}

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
  { kind: 'move'; delta: number } | { kind: 'first' } | { kind: 'last' } | { kind: 'enter' };

/**
 * Keyboard action of the character list. `onOption` = focus is on a list option (Home/End and
 * Enter only act there; elsewhere, e.g. on "Vstoupit do světa", the arrows still change the
 * selection and Enter is the button's own).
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
    default:
      return null;
  }
}

/** Applies a move/first/last action; returns the new index (unchanged for `enter`). */
export function applyListKey(action: ListKeyAction, current: number, count: number): number {
  switch (action.kind) {
    case 'move':
      return wrapIndex(current, action.delta, count);
    case 'first':
      return count > 0 ? 0 : -1;
    case 'last':
      return count - 1;
    case 'enter':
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
