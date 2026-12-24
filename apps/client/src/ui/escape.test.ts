import { describe, expect, it } from 'vitest';
import { escapeAction, type EscapeState } from './escape';

const WORLD: EscapeState = {
  screen: 'world',
  overlayOpen: false,
  menuOpen: false,
  characterOpen: false,
  hasTarget: false,
};

describe('escapeAction', () => {
  it('M7: closes the skill book after the menu and before the character window', () => {
    expect(escapeAction({ ...WORLD, menuOpen: true, skillBookOpen: true })).toBe('close_menu');
    expect(
      escapeAction({ ...WORLD, skillBookOpen: true, characterOpen: true, hasTarget: true }),
    ).toBe('close_skill_book');
    expect(escapeAction({ ...WORLD, overlayOpen: true, skillBookOpen: true })).toBe(
      'close_overlay',
    );
    expect(escapeAction({ ...WORLD, skillBookOpen: true, textEntry: true })).toBe('none');
  });

  it('closes an open overlay first, on any screen', () => {
    expect(escapeAction({ ...WORLD, overlayOpen: true, menuOpen: true, characterOpen: true })).toBe(
      'close_overlay',
    );
    expect(escapeAction({ ...WORLD, screen: 'title', overlayOpen: true })).toBe('close_overlay');
    expect(escapeAction({ ...WORLD, screen: 'title', overlayOpen: true, textEntry: true })).toBe(
      'close_overlay',
    );
  });

  it('closes the zone map (a fullscreen overlay, M4.5) before the panel and the target', () => {
    // The map is an overlay without the game menu: App passes overlayOpen = depth > 0.
    expect(
      escapeAction({ ...WORLD, overlayOpen: true, characterOpen: true, hasTarget: true }),
    ).toBe('close_overlay');
  });

  it('in the world: menu, then character window, then target, else opens the menu', () => {
    expect(escapeAction({ ...WORLD, menuOpen: true, characterOpen: true, hasTarget: true })).toBe(
      'close_menu',
    );
    expect(escapeAction({ ...WORLD, characterOpen: true, hasTarget: true })).toBe(
      'close_character',
    );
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
    const screens = [
      'boot',
      'title',
      'verify',
      'verify_link',
      'forgot_password',
      'reset_password',
      'characters',
    ] as const;
    for (const screen of screens) {
      expect(escapeAction({ ...WORLD, screen, hasTarget: true, characterOpen: true })).toBe('none');
    }
  });
});

describe('escapeAction with the character window (M4.14)', () => {
  it('closes the destroy dialog (an overlay) before the window below it', () => {
    expect(escapeAction({ ...WORLD, overlayOpen: true, characterOpen: true })).toBe(
      'close_overlay',
    );
    expect(escapeAction({ ...WORLD, characterOpen: true, textEntry: true })).toBe('none');
  });
});

describe('escapeAction with the admin menu (M4.10)', () => {
  it('the admin panel is an overlay: Esc closes it first, before the target or the menu', () => {
    // App passes overlayOpen = overlay depth > (game menu ? 1 : 0); the admin panel is one overlay.
    expect(escapeAction({ ...WORLD, overlayOpen: true, hasTarget: true })).toBe('close_overlay');
    expect(escapeAction({ ...WORLD, overlayOpen: true, textEntry: true })).toBe('close_overlay');
  });
});

describe('escapeAction with the conversation (M6)', () => {
  it('question → sale list → leave the shop → leave the talk → the other windows', () => {
    const open = { ...WORLD, skillBookOpen: true, characterOpen: true, hasTarget: true };
    const shop = { ...open, dialogueOpen: false };
    expect(escapeAction({ ...shop, menuOpen: true, shopLayer: 'question' })).toBe('close_menu');
    expect(escapeAction({ ...shop, overlayOpen: true, shopLayer: 'question' })).toBe(
      'close_overlay',
    );
    expect(escapeAction({ ...shop, shopLayer: 'question' })).toBe('close_question');
    expect(escapeAction({ ...shop, shopLayer: 'sale_list' })).toBe('close_sale_list');
    expect(escapeAction({ ...shop, shopLayer: 'window' })).toBe('close_shop');
    expect(escapeAction({ ...open, shopLayer: null, dialogueOpen: true })).toBe('close_dialogue');
    expect(escapeAction({ ...open, shopLayer: null })).toBe('close_skill_book');
  });

  it('closes the question of „Úkoly“, then the window, before the skill book (M6.1)', () => {
    const open = { ...WORLD, skillBookOpen: true, hasTarget: true };
    expect(escapeAction({ ...open, questLayer: 'question' })).toBe('close_quest_question');
    expect(escapeAction({ ...open, questLayer: 'window' })).toBe('close_quests');
    expect(escapeAction({ ...open, questLayer: 'window', dialogueOpen: true })).toBe(
      'close_dialogue',
    );
    expect(escapeAction({ ...open, questLayer: null })).toBe('close_skill_book');
    // ADR 0065: the hall of fame at a totem.
    expect(escapeAction({ ...open, questLayer: null, fameOpen: true })).toBe('close_fame');
  });

  it('leaves the text of the chat alone', () => {
    expect(escapeAction({ ...WORLD, dialogueOpen: true, textEntry: true })).toBe('none');
  });
});
