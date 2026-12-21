import type { CharacterSummary, PlayableClass } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { FALLBACK_CLASS_COLOR } from '../util/color';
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
  wrapIndex,
} from './lobby-model';

function character(id: number, name: string, classId = 'class.warrior'): CharacterSummary {
  return {
    id: `00000000-0000-4000-8000-00000000000${id}`,
    name,
    classId,
    level: id,
    zoneId: 'zone.start',
    appearance: {},
  };
}

const CHARACTERS = [
  character(1, 'Bořivoj'),
  character(2, 'Ludmila', 'class.mage'),
  character(3, 'Ota'),
];
const CLASSES: PlayableClass[] = [
  {
    id: 'class.warrior',
    nameKey: 'class.warrior.name',
    descriptionKey: 'x',
    color: '#aa3322',
    appearanceDefaults: {},
  },
  {
    id: 'class.mage',
    nameKey: 'class.mage.name',
    descriptionKey: 'y',
    color: 'bad',
    appearanceDefaults: {},
  },
];

describe('lobbyView', () => {
  it('shows the form alone without characters, the list otherwise', () => {
    expect(lobbyView(0, 7, false)).toBe('create_only');
    expect(lobbyView(0, 7, true)).toBe('create_only');
    expect(lobbyView(2, 7, false)).toBe('list');
    expect(lobbyView(2, 7, true)).toBe('create');
  });

  it('never shows the form when the account is full', () => {
    expect(canCreateCharacter(6, 7)).toBe(true);
    expect(canCreateCharacter(7, 7)).toBe(false);
    expect(lobbyView(7, 7, true)).toBe('list');
  });

  it('passes the slot counts to the plural message', () => {
    expect(slotParams(2, 7)).toEqual({ count: 2, max: 7 });
  });
});

describe('initialSelection', () => {
  it('selects the first character, or nothing in an empty list', () => {
    expect(initialSelection(CHARACTERS)).toBe(0);
    expect(initialSelection([])).toBe(-1);
    expect(initialSelection([], { id: CHARACTERS[1]?.id })).toBe(-1);
  });

  it('prefers a just created character, then the last selected one', () => {
    const id = CHARACTERS[2]?.id;
    expect(initialSelection(CHARACTERS, { id })).toBe(2);
    expect(initialSelection(CHARACTERS, { id, createdName: 'ludmila' })).toBe(1);
    expect(initialSelection(CHARACTERS, { id, createdName: 'Nikdo' })).toBe(2);
    expect(initialSelection(CHARACTERS, { id: 'gone' })).toBe(0);
  });
});

describe('list keyboard', () => {
  it('wraps the selection both ways', () => {
    expect(wrapIndex(0, 1, 3)).toBe(1);
    expect(wrapIndex(2, 1, 3)).toBe(0);
    expect(wrapIndex(0, -1, 3)).toBe(2);
    expect(wrapIndex(1, -4, 3)).toBe(0);
    expect(wrapIndex(-1, 1, 3)).toBe(1);
    expect(wrapIndex(0, 1, 0)).toBe(-1);
    expect(wrapIndex(0, 1, 1)).toBe(0);
  });

  it('maps keys to actions; Home/End/Enter only on an option', () => {
    expect(listKeyAction('ArrowDown', false)).toEqual({ kind: 'move', delta: 1 });
    expect(listKeyAction('ArrowUp', true)).toEqual({ kind: 'move', delta: -1 });
    expect(listKeyAction('Home', true)).toEqual({ kind: 'first' });
    expect(listKeyAction('End', true)).toEqual({ kind: 'last' });
    expect(listKeyAction('Enter', true)).toEqual({ kind: 'enter' });
    expect(listKeyAction('Home', false)).toBeNull();
    expect(listKeyAction('Enter', false)).toBeNull();
    expect(listKeyAction('a', true)).toBeNull();
  });

  it('applies actions to the index', () => {
    expect(applyListKey({ kind: 'move', delta: 1 }, 2, 3)).toBe(0);
    expect(applyListKey({ kind: 'first' }, 2, 3)).toBe(0);
    expect(applyListKey({ kind: 'last' }, 0, 3)).toBe(2);
    expect(applyListKey({ kind: 'enter' }, 1, 3)).toBe(1);
    expect(applyListKey({ kind: 'first' }, 0, 0)).toBe(-1);
  });
});

describe('preview subject and caption', () => {
  it('tints with the class colour, neutral for unknown or bad colours', () => {
    expect(previewSubjectOf('class.warrior', CLASSES)).toEqual({
      classId: 'class.warrior',
      color: '#aa3322',
    });
    expect(previewSubjectOf('class.mage', CLASSES).color).toBe(FALLBACK_CLASS_COLOR);
    expect(previewSubjectOf('class.unknown', CLASSES).color).toBe(FALLBACK_CLASS_COLOR);
  });

  it('passes a non-empty appearance to the preview (M4.3)', () => {
    const look = { body: 'sturdy', skin: 'fair' };
    const subject = previewSubjectOf('class.warrior', CLASSES, look);
    expect(subject).toEqual({ classId: 'class.warrior', color: '#aa3322', appearance: look });
    expect(subject.appearance).not.toBe(look);
    // Empty (old server) or missing: class defaults, no field.
    expect(previewSubjectOf('class.warrior', CLASSES, {})).not.toHaveProperty('appearance');
    expect(previewSubjectOf('class.warrior', CLASSES, null)).not.toHaveProperty('appearance');
  });

  it('describes a character and a new character', () => {
    expect(captionForCharacter(CHARACTERS[1] as CharacterSummary, CLASSES)).toEqual({
      name: 'Ludmila',
      classNameKey: 'class.mage.name',
      classId: 'class.mage',
      level: 2,
    });
    expect(captionForCharacter(character(4, 'Jan', 'class.gone'), CLASSES).classNameKey).toBeNull();
    expect(captionForNewCharacter('class.warrior', CLASSES)).toEqual({
      name: null,
      classNameKey: 'class.warrior.name',
      classId: 'class.warrior',
      level: null,
    });
    expect(captionForNewCharacter(null, CLASSES).classNameKey).toBeNull();
  });
});
