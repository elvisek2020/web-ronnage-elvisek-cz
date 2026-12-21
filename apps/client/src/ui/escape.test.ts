import { describe, expect, it } from 'vitest';
import { escapeAction, type EscapeState } from './escape';

const WORLD: EscapeState = {
  screen: 'world',
  overlayOpen: false,
  menuOpen: false,
  statsOpen: false,
  hasTarget: false,
};

describe('escapeAction', () => {
  it('closes an open overlay first, on any screen', () => {
    expect(escapeAction({ ...WORLD, overlayOpen: true, menuOpen: true, statsOpen: true })).toBe(
      'close_overlay',
    );
    expect(escapeAction({ ...WORLD, screen: 'title', overlayOpen: true })).toBe('close_overlay');
    expect(escapeAction({ ...WORLD, screen: 'title', overlayOpen: true, textEntry: true })).toBe(
      'close_overlay',
    );
  });

  it('in the world: menu, then character panel, then target, else opens the menu', () => {
    expect(escapeAction({ ...WORLD, menuOpen: true, statsOpen: true, hasTarget: true })).toBe(
      'close_menu',
    );
    expect(escapeAction({ ...WORLD, statsOpen: true, hasTarget: true })).toBe('close_stats');
    expect(escapeAction({ ...WORLD, hasTarget: true })).toBe('clear_target');
    expect(escapeAction(WORLD)).toBe('open_menu');
  });

  it('ignores world actions while typing in a text field', () => {
    expect(escapeAction({ ...WORLD, textEntry: true })).toBe('none');
    expect(escapeAction({ ...WORLD, menuOpen: true, textEntry: true })).toBe('none');
  });

  it('goes back to the title from the login screen (also from a text field)', () => {
    expect(escapeAction({ ...WORLD, screen: 'auth' })).toBe('back_to_title');
    expect(escapeAction({ ...WORLD, screen: 'auth', textEntry: true })).toBe('back_to_title');
    // A pending login/registration keeps the player on the form (M4.4 review fix).
    expect(escapeAction({ ...WORLD, screen: 'auth', authPending: true })).toBe('none');
    expect(escapeAction({ ...WORLD, screen: 'auth', authPending: true, textEntry: true })).toBe(
      'none',
    );
    // An open overlay still closes first.
    expect(escapeAction({ ...WORLD, screen: 'auth', authPending: true, overlayOpen: true })).toBe(
      'close_overlay',
    );
  });

  it('does nothing on the other screens', () => {
    for (const screen of ['boot', 'title', 'verify', 'verify_link', 'characters'] as const) {
      expect(escapeAction({ ...WORLD, screen, hasTarget: true, statsOpen: true })).toBe('none');
    }
  });
});
