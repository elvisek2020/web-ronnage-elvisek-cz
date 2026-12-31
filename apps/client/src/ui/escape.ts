/**
 * What the Esc key does (M4.4 §3.8). Pure so every branch is unit-tested; `App.escape()` feeds it
 * the current state and performs the action. Order: an open overlay first (settings, about, the map,
 * also inside the game menu), then in the world the game menu, the windows and the target; otherwise Esc
 * opens the game menu. On the login screen and on „Jak chceš hrát?“ (G1) Esc goes back to the title (not while a
 * login/registration request is in flight).
 * M4.20: the windows say themselves what they close and in which order (`EscapePart`): a question, then a page
 * inside a window, then the window. No window is named here.
 */
import type { EscapePart } from '../host/parts';
import type { ShellScreen } from './screen-presentation';

export interface EscapeState {
  screen: ShellScreen;
  /** An overlay panel is open above the screen (not counting the game menu itself). */
  overlayOpen: boolean;
  /** The in-world game menu is open. */
  menuOpen: boolean;
  /** Steps of the windows, in the order they are asked (`WorldHost.escapes`). */
  parts: readonly EscapePart[];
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

/** An action of the app, or the step of a window to run. */
export type EscapeAction =
  | 'close_overlay'
  | 'close_menu'
  | EscapePart
  | 'clear_target'
  | 'open_menu'
  | 'back_to_title'
  | 'none';

export function escapeAction(state: EscapeState): EscapeAction {
  if (state.overlayOpen) return 'close_overlay';
  if (state.screen === 'entry' || state.screen === 'phone_welcome') return 'back_to_title';
  if (state.screen === 'auth') return state.authPending === true ? 'none' : 'back_to_title';
  if (state.screen !== 'world' || state.textEntry === true) return 'none';
  if (state.menuOpen) return 'close_menu';
  const part = state.parts.find((step) => step.active());
  if (part) return part;
  return state.hasTarget ? 'clear_target' : 'open_menu';
}
