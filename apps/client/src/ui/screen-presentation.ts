/**
 * What each app screen looks and sounds like (M4.4 §3.1, §3.6): which backdrop art slot sits
 * behind it, which music context plays and whether the 3D world is drawn. Pure; the app applies
 * it on every navigation (`Hud.setBackdrop`, `GameAudio.setScreen`, `WorldView.setRendering`).
 */
import type { AudioScreen } from '../audio/types';

/** Logical screens of the app state machine (`App`). P1 adds the password reset screens, G1 „Jak chceš hrát?“ and the first character of a guest. */
export type ShellScreen =
  | 'boot'
  | 'title'
  | 'phone_welcome'
  | 'entry'
  | 'guest_new'
  | 'auth'
  | 'verify'
  | 'verify_link'
  | 'forgot_password'
  | 'reset_password'
  | 'characters'
  | 'world';

/** Full-bleed backdrop slots (key art with a CSS fallback); null = transparent (the world). */
export type BackdropSlot = 'title' | 'lobby';

export interface ScreenPresentation {
  art: BackdropSlot | null;
  audio: AudioScreen;
  /** The world canvas renders frames (only in the world; the lobby preview has its own). */
  worldRendering: boolean;
}

const TITLE: ScreenPresentation = { art: 'title', audio: 'title', worldRendering: false };

export function screenPresentation(screen: ShellScreen): ScreenPresentation {
  switch (screen) {
    case 'characters':
    case 'guest_new':
      return { art: 'lobby', audio: 'lobby', worldRendering: false };
    case 'world':
      return { art: null, audio: 'world', worldRendering: true };
    case 'boot':
    case 'title':
    case 'phone_welcome':
    case 'entry':
    case 'auth':
    case 'verify':
    case 'verify_link':
    case 'forgot_password':
    case 'reset_password':
      return TITLE;
  }
}
