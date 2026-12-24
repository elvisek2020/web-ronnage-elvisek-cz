/**
 * What the Esc key does (M4.4 §3.8). Pure so every branch is unit-tested; `App.escape()` feeds it
 * the current state and performs the action. Order: an open overlay first (settings, controls,
 * about – also inside the game menu), then in the world the game menu, the character window and the
 * target; otherwise Esc opens the game menu. On the login screen Esc goes back to the title (not
 * while a login/registration request is in flight).
 * M7: the skill book (K) closes after the game menu and before the character window
 * (M4.14: stats and bag in one non-modal window, `C` / `I`).
 * M6 (docs/milestones/M6.md §12.2): after the game menu come the trade window (question on the leaf →
 * sale list → the shop with its conversation, M4.16) and the dialogue. M6.1: then the window „Úkoly“ (its question
 * first), before the skill book. ADR 0065: the hall of fame at a totem closes at the same place as „Úkoly“.
 */
import type { ShopLayer } from '../shop/shop-desk';
import type { ShellScreen } from './screen-presentation';

export interface EscapeState {
  screen: ShellScreen;
  /** An overlay panel is open above the screen (not counting the game menu itself). */
  overlayOpen: boolean;
  /** The in-world game menu is open. */
  menuOpen: boolean;
  /** M4.14: the character window (C, I) is open. */
  characterOpen: boolean;
  /** M7: the skill book panel (K) is open. */
  skillBookOpen?: boolean;
  /** M6: topmost thing of the open trade window, null = no trade window. */
  shopLayer?: ShopLayer | null;
  /** M6: the dialogue window is open. */
  dialogueOpen?: boolean;
  /** M6.1: the window „Úkoly“: `question` = „Zahodit úkol?“ is asked, null = closed. */
  questLayer?: 'question' | 'window' | null;
  /** ADR 0065: the window „Síň slávy“ is open. */
  fameOpen?: boolean;
  /** A target is selected and can be cleared now (alive and connected). */
  hasTarget: boolean;
  /**
   * The key was pressed in a text field (e-mail, password, character name). Only "leave this
   * panel" actions apply there (close an overlay, back to the title); world actions do not.
   */
  textEntry?: boolean;
  /**
   * A login/registration request from the auth screen is in flight: Esc must not leave the screen
   * (the request's result would otherwise navigate away from wherever the player went).
   */
  authPending?: boolean;
}

export type EscapeAction =
  | 'close_overlay'
  | 'close_menu'
  | 'close_question'
  | 'close_sale_list'
  | 'close_shop'
  | 'close_dialogue'
  | 'close_quest_question'
  | 'close_quests'
  | 'close_fame'
  | 'close_skill_book'
  | 'close_character'
  | 'clear_target'
  | 'open_menu'
  | 'back_to_title'
  | 'none';

export function escapeAction(state: EscapeState): EscapeAction {
  if (state.overlayOpen) return 'close_overlay';
  if (state.screen === 'auth') return state.authPending === true ? 'none' : 'back_to_title';
  if (state.screen !== 'world' || state.textEntry === true) return 'none';
  if (state.menuOpen) return 'close_menu';
  if (state.shopLayer === 'question') return 'close_question';
  if (state.shopLayer === 'sale_list') return 'close_sale_list';
  if (state.shopLayer === 'window') return 'close_shop';
  if (state.dialogueOpen === true) return 'close_dialogue';
  if (state.questLayer === 'question') return 'close_quest_question';
  if (state.questLayer === 'window') return 'close_quests';
  if (state.fameOpen === true) return 'close_fame';
  if (state.skillBookOpen === true) return 'close_skill_book';
  if (state.characterOpen) return 'close_character';
  if (state.hasTarget) return 'clear_target';
  return 'open_menu';
}
