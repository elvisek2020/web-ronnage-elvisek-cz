/**
 * What the game says after a keyboard that left nothing of the page (docs/modules/client-phone.md „Klávesnice a texty“): a small iPhone on its
 * side with a row of tabs. Nobody sees what he writes there and no page can help it, so the player hears what does. Once before the world and
 * once in it, for as long as the page lives.
 */
import { el } from '../../dom';
import { icon } from '../../icons';
import type { TouchPage } from '../page';
import './blind-note.css';

/** Less than this over the keyboard is no row to write in. */
export const BLIND_PX = 30;
export const BLIND_NOTE_MS = 12_000;

export interface BlindNote {
  /** The keyboard is gone again after it covered the page. */
  show(): void;
  /** Somebody writes again. */
  hide(): void;
}

export function createBlindNote({ hud, t }: Pick<TouchPage, 'hud' | 't'>): BlindNote {
  const told = new Set<string>();
  let shown: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const hide = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    shown?.remove();
    shown = null;
  };
  return {
    hide,
    show() {
      // Upright a sign covers the world: there only fewer tabs help.
      const key = hud.querySelector('.hud__screen > .screen--world')
        ? 'ui.phone.blind_world'
        : 'ui.phone.blind';
      if (told.has(key)) return;
      told.add(key);
      hide();
      const label = t('ui.phone.blind_close');
      const close = el(
        'button',
        {
          className: 'phone-blind__close',
          attrs: { type: 'button', 'aria-label': label, title: label },
        },
        icon('close'),
      );
      close.addEventListener('click', hide);
      shown = el(
        'div',
        {
          className: 'phone-blind',
          attrs: { role: 'status', 'data-testid': 'phone-blind', 'data-hud-solid': '' },
        },
        el('p', { className: 'phone-blind__text', text: t(key) }),
        close,
      );
      hud.append(shown);
      timer = setTimeout(hide, BLIND_NOTE_MS);
    },
  };
}
