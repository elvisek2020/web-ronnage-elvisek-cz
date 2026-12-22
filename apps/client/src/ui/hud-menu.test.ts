import { describe, expect, it } from 'vitest';
import { defaultBindings } from '../input/keymap';
import {
  HUD_MENU_ICONS,
  HUD_MENU_ITEMS,
  HUD_MENU_KEY_ACTIONS,
  ariaKeyShortcut,
  bagFillText,
  hudMenuLabelKey,
  hudMenuTooltip,
} from './hud-menu';

/** A translator that shows the key and its parameters (enough to check what is asked for). */
const t = (key: string, params?: Record<string, unknown>) =>
  params ? `${key}${JSON.stringify(params)}` : key;

describe('window buttons next to the action bar (M4.11)', () => {
  it('lists inventory first, then character, skills and map', () => {
    expect(HUD_MENU_ITEMS).toEqual(['inventory', 'character', 'skills', 'map']);
    expect(HUD_MENU_ITEMS.map(hudMenuLabelKey)).toEqual([
      'ui.hud_menu.inventory',
      'ui.hud_menu.character',
      'ui.hud_menu.skills',
      'ui.hud_menu.map',
    ]);
  });

  it('opens the same panels as the keys I, C, K and M by default', () => {
    expect(HUD_MENU_KEY_ACTIONS).toEqual({
      inventory: 'inventory',
      character: 'character',
      skills: 'skill_book',
      map: 'map',
    });
    const bindings = defaultBindings();
    const codes = HUD_MENU_ITEMS.map((id) => bindings[HUD_MENU_KEY_ACTIONS[id]][0]);
    expect(codes).toEqual(['KeyI', 'KeyC', 'KeyK', 'KeyM']);
    // Round 2: the map button draws a compass (the folded map looked like the open book).
    expect(Object.values(HUD_MENU_ICONS)).toEqual(['bag', 'person', 'book', 'compass']);
  });

  it('names the bound key in the tooltip, the label alone when unbound', () => {
    expect(hudMenuTooltip(t, 'ui.hud_menu.inventory', 'I')).toBe(
      'ui.hud_menu.tooltip{"label":"ui.hud_menu.inventory","key":"I"}',
    );
    expect(hudMenuTooltip(t, 'ui.hud_menu.map', null)).toBe('ui.hud_menu.map');
  });

  it('derives aria-keyshortcuts only for keys with a reliable name', () => {
    expect(ariaKeyShortcut('KeyI')).toBe('I');
    expect(ariaKeyShortcut('Digit7')).toBe('7');
    expect(ariaKeyShortcut('F10')).toBe('F10');
    expect(ariaKeyShortcut('F25')).toBeNull();
    expect(ariaKeyShortcut('Semicolon')).toBeNull();
    expect(ariaKeyShortcut('Numpad1')).toBeNull();
    expect(ariaKeyShortcut(null)).toBeNull();
  });

  it('shows the bag fill on the inventory button, hidden without an inventory', () => {
    expect(bagFillText({ used: 12, total: 40 })).toBe('12/40');
    expect(bagFillText({ used: 45, total: 40 })).toBe('40/40');
    expect(bagFillText({ used: -1, total: 40 })).toBe('0/40');
    expect(bagFillText({ used: Number.NaN, total: 40 })).toBe('0/40');
    expect(bagFillText({ used: 3, total: 0 })).toBe('');
    expect(bagFillText(null)).toBe('');
  });
});
