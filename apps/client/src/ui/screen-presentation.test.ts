import { describe, expect, it } from 'vitest';
import { screenPresentation, type ShellScreen } from './screen-presentation';

describe('screenPresentation', () => {
  it('shows the title art and music on the title, login, verify and message screens', () => {
    for (const screen of ['boot', 'title', 'entry', 'auth', 'verify', 'verify_link'] as const) {
      expect(screenPresentation(screen)).toEqual({
        art: 'title',
        audio: 'title',
        worldRendering: false,
      });
    }
  });

  it('uses the lobby art and music for the character select and the first character of a guest', () => {
    for (const screen of ['characters', 'guest_new'] as const)
      expect(screenPresentation(screen)).toEqual({
        art: 'lobby',
        audio: 'lobby',
        worldRendering: false,
      });
  });

  it('renders the world (no backdrop) only in the world', () => {
    expect(screenPresentation('world')).toEqual({
      art: null,
      audio: 'world',
      worldRendering: true,
    });
    const screens: ShellScreen[] = [
      'boot',
      'title',
      'auth',
      'verify',
      'verify_link',
      'forgot_password',
      'reset_password',
      'characters',
    ];
    expect(screens.some((screen) => screenPresentation(screen).worldRendering)).toBe(false);
  });

  it('keeps the title look on the password reset screens (P1)', () => {
    for (const screen of ['forgot_password', 'reset_password'] as const) {
      expect(screenPresentation(screen)).toEqual({
        art: 'title',
        audio: 'title',
        worldRendering: false,
      });
    }
  });
});
