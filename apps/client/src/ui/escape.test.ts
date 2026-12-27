import { describe, expect, it } from 'vitest';
import { ESCAPE_ORDER, oneWindow, type ClientFeaturePart, type EscapePart } from '../host/parts';
import { WorldHost } from '../host/world-host';
import { escapeAction, type EscapeState } from './escape';

/** What is open, in the words of the time before M4.20; the steps are ordered by the real host. */
interface Open extends Omit<EscapeState, 'parts'> {
  characterOpen: boolean;
  skillBookOpen?: boolean;
  shopLayer?: 'question' | 'sale_list' | 'window' | null;
  dialogueOpen?: boolean;
  questLayer?: 'question' | 'window' | null;
  fameOpen?: boolean;
}

const WORLD: Open = {
  screen: 'world',
  overlayOpen: false,
  menuOpen: false,
  characterOpen: false,
  hasTarget: false,
};

/** Name of the action; a step of a window answers with its own. */
function act(open: Open): string {
  let ran: string | null = null;
  const step = (order: number, name: string, active: boolean): EscapePart => ({
    order,
    active: () => active,
    run: () => (ran = name),
  });
  const large = (id: string, isOpen: boolean): ClientFeaturePart =>
    oneWindow({ id, group: 'large', isOpen: () => isOpen, close: () => (ran = `close_${id}`) });
  const { question, inside, window } = ESCAPE_ORDER;
  // As the windows say it themselves (`npc-windows.ts`, `quests-ui.ts`) and as `app.ts` lists them.
  const parts: Readonly<Record<string, ClientFeaturePart>> = {
    npc: {
      escape: [
        step(question, 'close_question', open.shopLayer === 'question'),
        step(inside, 'close_sale_list', open.shopLayer === 'sale_list'),
        step(window, 'close_shop', open.shopLayer === 'window'),
        step(window, 'close_dialogue', open.dialogueOpen === true),
      ],
    },
    quests: {
      escape: [
        step(question, 'close_quest_question', open.questLayer === 'question'),
        step(window, 'close_quests', (open.questLayer ?? null) !== null),
      ],
    },
    fame: large('fame', open.fameOpen === true),
    skills: large('skill_book', open.skillBookOpen === true),
    character: large('character', open.characterOpen),
  };
  const host = new WorldHost(
    Object.entries(parts).map(([id, part]) => ({ id, part })),
    {} as never,
    () => undefined,
  );
  const action = escapeAction({ ...open, parts: host.escapes });
  if (typeof action === 'string') return action;
  action.run();
  return ran ?? 'a step that does nothing';
}

describe('escapeAction', () => {
  it('M7: closes the skill book after the menu and before the character window', () => {
    expect(act({ ...WORLD, menuOpen: true, skillBookOpen: true })).toBe('close_menu');
    expect(act({ ...WORLD, skillBookOpen: true, characterOpen: true, hasTarget: true })).toBe(
      'close_skill_book',
    );
    expect(act({ ...WORLD, overlayOpen: true, skillBookOpen: true })).toBe('close_overlay');
    expect(act({ ...WORLD, skillBookOpen: true, textEntry: true })).toBe('none');
  });

  it('closes an open overlay first, on any screen', () => {
    expect(act({ ...WORLD, overlayOpen: true, menuOpen: true, characterOpen: true })).toBe(
      'close_overlay',
    );
    expect(act({ ...WORLD, screen: 'title', overlayOpen: true })).toBe('close_overlay');
    expect(act({ ...WORLD, screen: 'title', overlayOpen: true, textEntry: true })).toBe(
      'close_overlay',
    );
  });

  it('closes the zone map (a fullscreen overlay, M4.5) before the panel and the target', () => {
    // The map is an overlay without the game menu: App passes overlayOpen = depth > 0.
    expect(act({ ...WORLD, overlayOpen: true, characterOpen: true, hasTarget: true })).toBe(
      'close_overlay',
    );
  });

  it('in the world: menu, then character window, then target, else opens the menu', () => {
    expect(act({ ...WORLD, menuOpen: true, characterOpen: true, hasTarget: true })).toBe(
      'close_menu',
    );
    expect(act({ ...WORLD, characterOpen: true, hasTarget: true })).toBe('close_character');
    expect(act({ ...WORLD, hasTarget: true })).toBe('clear_target');
    expect(act(WORLD)).toBe('open_menu');
  });

  it('ignores world actions while typing in a text field', () => {
    expect(act({ ...WORLD, textEntry: true })).toBe('none');
    expect(act({ ...WORLD, menuOpen: true, textEntry: true })).toBe('none');
  });

  it('goes back to the title from the login screen (also from a text field)', () => {
    expect(act({ ...WORLD, screen: 'auth' })).toBe('back_to_title');
    expect(act({ ...WORLD, screen: 'auth', textEntry: true })).toBe('back_to_title');
    // A pending login/registration keeps the player on the form (M4.4 review fix).
    expect(act({ ...WORLD, screen: 'auth', authPending: true })).toBe('none');
    expect(act({ ...WORLD, screen: 'auth', authPending: true, textEntry: true })).toBe('none');
    // An open overlay still closes first.
    expect(act({ ...WORLD, screen: 'auth', authPending: true, overlayOpen: true })).toBe(
      'close_overlay',
    );
  });

  it('G1: goes back to the title from „Jak chceš hrát?“; the creation of a guest has its own way back', () => {
    expect(act({ ...WORLD, screen: 'entry' })).toBe('back_to_title');
    expect(act({ ...WORLD, screen: 'entry', overlayOpen: true })).toBe('close_overlay');
    expect(act({ ...WORLD, screen: 'guest_new' })).toBe('none');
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
      expect(act({ ...WORLD, screen, hasTarget: true, characterOpen: true })).toBe('none');
    }
  });
});

describe('escapeAction with the character window (M4.14)', () => {
  it('closes the destroy dialog (an overlay) before the window below it', () => {
    expect(act({ ...WORLD, overlayOpen: true, characterOpen: true })).toBe('close_overlay');
    expect(act({ ...WORLD, characterOpen: true, textEntry: true })).toBe('none');
  });
});

describe('escapeAction with the admin menu (M4.10)', () => {
  it('the admin panel is an overlay: Esc closes it first, before the target or the menu', () => {
    // App passes overlayOpen = overlay depth > (game menu ? 1 : 0); the admin panel is one overlay.
    expect(act({ ...WORLD, overlayOpen: true, hasTarget: true })).toBe('close_overlay');
    expect(act({ ...WORLD, overlayOpen: true, textEntry: true })).toBe('close_overlay');
  });
});

describe('escapeAction with the conversation (M6)', () => {
  it('question → sale list → leave the shop → leave the talk → the other windows', () => {
    const open = { ...WORLD, skillBookOpen: true, characterOpen: true, hasTarget: true };
    const shop = { ...open, dialogueOpen: false };
    expect(act({ ...shop, menuOpen: true, shopLayer: 'question' })).toBe('close_menu');
    expect(act({ ...shop, overlayOpen: true, shopLayer: 'question' })).toBe('close_overlay');
    expect(act({ ...shop, shopLayer: 'question' })).toBe('close_question');
    expect(act({ ...shop, shopLayer: 'sale_list' })).toBe('close_sale_list');
    expect(act({ ...shop, shopLayer: 'window' })).toBe('close_shop');
    expect(act({ ...open, shopLayer: null, dialogueOpen: true })).toBe('close_dialogue');
    expect(act({ ...open, shopLayer: null })).toBe('close_skill_book');
  });

  it('closes the question of „Úkoly“, then the window, before the skill book (M6.1)', () => {
    const open = { ...WORLD, skillBookOpen: true, hasTarget: true };
    expect(act({ ...open, questLayer: 'question' })).toBe('close_quest_question');
    expect(act({ ...open, questLayer: 'window' })).toBe('close_quests');
    expect(act({ ...open, questLayer: 'window', dialogueOpen: true })).toBe('close_dialogue');
    expect(act({ ...open, questLayer: null })).toBe('close_skill_book');
    // ADR 0065: the hall of fame at a totem.
    expect(act({ ...open, questLayer: null, fameOpen: true })).toBe('close_fame');
  });

  it('leaves the text of the chat alone', () => {
    expect(act({ ...WORLD, dialogueOpen: true, textEntry: true })).toBe('none');
  });
});

describe('escapeAction over every state (M4.20)', () => {
  /** One large window is open at most; each layer with what Esc does there. */
  const LAYERS: readonly (readonly [Partial<Open>, string | null])[] = [
    [{}, null],
    [{ shopLayer: 'question' }, 'close_question'],
    [{ shopLayer: 'sale_list' }, 'close_sale_list'],
    [{ shopLayer: 'window' }, 'close_shop'],
    [{ dialogueOpen: true }, 'close_dialogue'],
    [{ questLayer: 'question' }, 'close_quest_question'],
    [{ questLayer: 'window' }, 'close_quests'],
    [{ fameOpen: true }, 'close_fame'],
    [{ skillBookOpen: true }, 'close_skill_book'],
    [{ characterOpen: true }, 'close_character'],
  ];
  const BOTH = [false, true];

  it.each(LAYERS)('%o', (layer, closes) => {
    for (const overlayOpen of BOTH)
      for (const textEntry of BOTH)
        for (const menuOpen of BOTH)
          for (const hasTarget of BOTH) {
            const expected = overlayOpen
              ? 'close_overlay'
              : textEntry
                ? 'none'
                : menuOpen
                  ? 'close_menu'
                  : (closes ?? (hasTarget ? 'clear_target' : 'open_menu'));
            const state = { ...WORLD, ...layer, overlayOpen, textEntry, menuOpen, hasTarget };
            expect(act(state), JSON.stringify(state)).toBe(expected);
          }
  });
});
