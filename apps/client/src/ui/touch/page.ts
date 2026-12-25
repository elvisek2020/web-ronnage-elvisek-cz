import type { Translate } from '../../i18n/translator';
import type { WorldView } from '../../render';

/** What the modules of `startTouch` (index.ts) get, once per page. */
export interface TouchPage {
  /** `.hud`: every screen, window and overlay. */
  readonly hud: HTMLElement;
  readonly t: Translate;
  /** Null without WebGL. */
  readonly view: WorldView | null;
}
