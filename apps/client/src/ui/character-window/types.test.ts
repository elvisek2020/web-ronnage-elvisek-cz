import { describe, expect, it } from 'vitest';
import { toggleSection, toggleWindow, type CharacterWindowState } from './types';

const closed: CharacterWindowState = { open: false, section: 'character' };

describe('character window state (M4.14)', () => {
  it('opens at the section of the key and closes with the same key', () => {
    const bag = toggleSection(closed, 'bag');
    expect(bag).toEqual({ open: true, section: 'bag' });
    expect(toggleSection(bag, 'bag').open).toBe(false);
    expect(toggleSection(toggleSection(closed, 'character'), 'character').open).toBe(false);
  });

  it('moves to the other section instead of closing', () => {
    const bag = toggleSection(closed, 'bag');
    const character = toggleSection(bag, 'character');
    expect(character).toEqual({ open: true, section: 'character' });
    expect(toggleSection(character, 'character').open).toBe(false);
  });

  it('opens and closes with the window button whatever the section', () => {
    expect(toggleWindow(closed)).toEqual({ open: true, section: 'character' });
    expect(toggleWindow({ open: true, section: 'bag' }).open).toBe(false);
  });
});
