import type { CharacterSummary, PlayableClass } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { equippedGearOf } from '../render/figures/appearance-render';
import {
  hasContent,
  shippedCatalogs,
  starterGear,
} from '../render/figures/wardrobe/shipped-fixture';
import { FALLBACK_CLASS_COLOR } from '../util/color';
import {
  applyListKey,
  canCreateCharacter,
  canDeleteCharacter,
  characterSubjectOf,
  deleteDialogHint,
  deleteDialogState,
  DELETE_DIALOG_HINT_KEYS,
  initialSelection,
  listKeyAction,
  lobbyCreateEntry,
  lobbyScreenOf,
  lobbyView,
  newCharacterSubject,
  previewSubjectOf,
  slotParams,
  wrapIndex,
  zoneNameKey,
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

  it('passes the slot counts to the counter message', () => {
    expect(slotParams(2, 7)).toEqual({ count: 2, max: 7 });
  });
});

describe('two screens (M4.14)', () => {
  it('maps every view to the selection or the creation screen', () => {
    expect(lobbyScreenOf('list')).toBe('select');
    expect(lobbyScreenOf('create')).toBe('create');
    expect(lobbyScreenOf('create_only')).toBe('create');
  });

  it('names the place of a card by its zone', () => {
    expect(zoneNameKey('zone.greenhollow')).toBe('zone.greenhollow.name');
  });
});

describe('three characters per account (M4.9)', () => {
  const MAX = 3;

  it('walks the views through 0–3 characters', () => {
    expect(lobbyView(0, MAX, false)).toBe('create_only');
    expect(lobbyView(1, MAX, false)).toBe('list');
    expect(lobbyView(1, MAX, true)).toBe('create');
    expect(lobbyView(2, MAX, true)).toBe('create');
    expect(lobbyView(3, MAX, true)).toBe('list');
  });

  it('offers "Nová postava" below the maximum and the full note at it', () => {
    for (const count of [0, 1, 2]) {
      expect(canCreateCharacter(count, MAX)).toBe(true);
      expect(lobbyCreateEntry(count, MAX)).toEqual({
        kind: 'new',
        labelKey: 'ui.lobby.new_character',
        freeSlots: MAX - count,
      });
    }
    expect(canCreateCharacter(3, MAX)).toBe(false);
    expect(lobbyCreateEntry(3, MAX)).toEqual({ kind: 'full', noteKey: 'ui.lobby.slots_full' });
    // A lowered limit on the server never offers more.
    expect(lobbyCreateEntry(4, MAX).kind).toBe('full');
  });

  it('counts "Postavy: N / 3"', () => {
    expect(slotParams(0, MAX)).toEqual({ count: 0, max: 3 });
    expect(slotParams(2, MAX)).toEqual({ count: 2, max: 3 });
    expect(slotParams(3, MAX)).toEqual({ count: 3, max: 3 });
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

  it('opens with the character played last, on a fresh page and after a deletion', () => {
    const played = CHARACTERS.map((character, index) => ({
      ...character,
      lastPlayedAt: ['2026-12-20T10:00:00.000Z', '2026-12-24T09:30:00.000Z', undefined][index],
    }));
    expect(initialSelection(played)).toBe(1);
    expect(initialSelection(played, { id: played[2]?.id })).toBe(2);
    expect(initialSelection(played, { id: 'gone' })).toBe(1);
    // The one played last is gone: the one before it; nothing played: the first.
    expect(initialSelection(played.filter((_, index) => index !== 1))).toBe(0);
    expect(initialSelection(played.slice(2))).toBe(0);
    expect(initialSelection([...played].reverse())).toBe(1);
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
    expect(applyListKey({ kind: 'delete' }, 1, 3)).toBe(1);
  });

  it('maps Delete to the delete action only on an option (M4.11)', () => {
    expect(listKeyAction('Delete', true)).toEqual({ kind: 'delete' });
    expect(listKeyAction('Delete', false)).toBeNull();
    expect(listKeyAction('Backspace', true)).toBeNull();
  });
});

describe('character deletion (M4.11)', () => {
  const MAX = 3;

  it('offers "Smazat postavu" only in the list view with a selection and a wired action', () => {
    expect(canDeleteCharacter('list', 0, true)).toBe(true);
    expect(canDeleteCharacter('list', 2, true)).toBe(true);
    expect(canDeleteCharacter('list', 0, false)).toBe(false);
    expect(canDeleteCharacter('list', -1, true)).toBe(false);
    expect(canDeleteCharacter('create', 0, true)).toBe(false);
    expect(canDeleteCharacter('create_only', -1, true)).toBe(false);
  });

  it('adds the delete hint to the full note only when deletion is available', () => {
    expect(lobbyCreateEntry(3, MAX, true)).toEqual({
      kind: 'full',
      noteKey: 'ui.lobby.slots_full',
      hintKey: 'ui.character_delete.slots_full_hint',
    });
    expect(lobbyCreateEntry(3, MAX, false)).toEqual({
      kind: 'full',
      noteKey: 'ui.lobby.slots_full',
    });
    expect(lobbyCreateEntry(2, MAX, true)).toEqual({
      kind: 'new',
      labelKey: 'ui.lobby.new_character',
      freeSlots: 1,
    });
  });

  it('enables the confirm button only for the exact name and hides the hint while empty', () => {
    expect(deleteDialogState('', 'Bořivoj', false)).toEqual({
      confirmEnabled: false,
      showMismatch: false,
    });
    expect(deleteDialogState('   ', 'Bořivoj', false)).toEqual({
      confirmEnabled: false,
      showMismatch: false,
    });
    expect(deleteDialogState('Bořiv', 'Bořivoj', false)).toEqual({
      confirmEnabled: false,
      showMismatch: true,
    });
    // Case and diacritics matter, like on the server.
    expect(deleteDialogState('bořivoj', 'Bořivoj', false).confirmEnabled).toBe(false);
    expect(deleteDialogState('Borivoj', 'Bořivoj', false).confirmEnabled).toBe(false);
    expect(deleteDialogState('Bořivoj', 'Bořivoj', false)).toEqual({
      confirmEnabled: true,
      showMismatch: false,
    });
    // Surrounding spaces and a decomposed "ř" (NFD) still match.
    expect(deleteDialogState('  Bořivoj ', 'Bořivoj', false).confirmEnabled).toBe(true);
    expect(deleteDialogState('Bořivoj'.normalize('NFD'), 'Bořivoj', false).confirmEnabled).toBe(
      true,
    );
  });

  it('keeps the confirm button disabled while the request runs', () => {
    expect(deleteDialogState('Bořivoj', 'Bořivoj', true)).toEqual({
      confirmEnabled: false,
      showMismatch: false,
    });
  });
});

describe('preview subject', () => {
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
});

describe('deleteDialogHint (M4.11 round 3)', () => {
  it('stays neutral while typing and warns only after the field was committed', () => {
    expect(deleteDialogHint('', 'Bořivoj', false, false)).toBe('rule');
    expect(deleteDialogHint('Bořiv', 'Bořivoj', false, false)).toBe('rule');
    expect(deleteDialogHint('Bořiv', 'Bořivoj', false, true)).toBe('mismatch');
    // Nothing typed is never a mismatch, even after leaving the field.
    expect(deleteDialogHint('  ', 'Bořivoj', false, true)).toBe('rule');
  });

  it('confirms a match and says nothing while the request runs', () => {
    expect(deleteDialogHint('Bořivoj', 'Bořivoj', false, false)).toBe('ready');
    expect(deleteDialogHint('Bořivoj', 'Bořivoj', false, true)).toBe('ready');
    expect(deleteDialogHint('Bořivoj', 'Bořivoj', true, false)).toBe('none');
  });

  it('maps every hint to a key (none = empty line)', () => {
    expect(DELETE_DIALOG_HINT_KEYS).toEqual({
      rule: 'ui.character_delete.rule',
      mismatch: 'ui.character_delete.mismatch',
      ready: 'ui.character_delete.ready',
      none: null,
    });
  });
});

describe.skipIf(!hasContent)('the figure in the lobby (M6.5)', () => {
  const { render, items } = hasContent ? shippedCatalogs() : ({} as never);
  const dressed = {
    ...character(1, 'Lada'),
    gear: { weapon: 'item.oak_cudgel', offhand: '', worn: 'guild_helm,guild_armor,,,' },
  };

  it('has on it what the character of the list has', () => {
    expect(characterSubjectOf(dressed, CLASSES, items, false)).toEqual({
      classId: 'class.warrior',
      color: '#aa3322',
      equipped: { weapon: 'asset.weapon_oak_cudgel', offhand: null },
      worn: 'guild_helm,guild_armor,,,',
    });
    expect(characterSubjectOf(dressed, CLASSES, items, true).worn).toBe(',guild_armor,,,');
  });

  it('claims nothing when the server does not say', () => {
    const silent = characterSubjectOf(character(1, 'Lada'), CLASSES, items, true);
    expect(silent).toEqual(previewSubjectOf('class.warrior', CLASSES));
  });

  it('shows a character that is being made in all it begins with, only without the cap or hood', () => {
    for (const [classId, gear] of Object.entries(starterGear())) {
      const [head, ...rest] = gear.worn.split(',');
      expect(head, classId).not.toBe('');
      expect(rest.join(''), classId).toBe('');
      expect(newCharacterSubject(classId, CLASSES).worn).toBe('');
      const { weapon, offhand } = render.classes[classId]!;
      expect(equippedGearOf(gear.weapon, gear.offhand, items)).toEqual({
        weapon: weapon ?? null,
        offhand: offhand ?? null,
      });
    }
  });
});
