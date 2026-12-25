/**
 * M4.20 (docs/modules/client-host.md): what the open window of the world HUD does around itself: the dimmed world
 * (`.rl-scrim`), the room of the chat and of the notices beside the window and the picture that moves aside.
 */
import type { WindowStage } from '../host/windows';
import type { WorldView } from '../render';
import { viewShiftFor } from './character-window/character-window-model';
import type { ChatUi } from './chat';
import { gradients, h, setVars } from './ledger';
import type { WorldHud } from './screens/world-hud';
import { keyboardLift } from './touch/keyboard';

export interface WindowStageOptions {
  hud: Pick<WorldHud, 'element' | 'mountScrim'>;
  /** Layer the large windows stand in (`.hud__character-slot`). */
  slot: HTMLElement;
  /** Height of the character window in local px, 0 = closed: the loot toasts stand on it. */
  toastsAbove: () => number;
  chat: Pick<ChatUi, 'setCovered'>;
  world: Pick<WorldView, 'setPlatesHidden' | 'setViewShift'> | null;
  changed: () => void;
}

/** Safari makes `innerHeight` smaller while its keyboard pushes the page up; the page stays as high as it was. */
const pageHeight = () =>
  keyboardLift() > 0 ? document.documentElement.clientHeight : window.innerHeight;

export function createWindowStage(options: WindowStageOptions): WindowStage {
  const { hud, slot, world } = options;
  const { style } = hud.element;
  const scrim = h('span', 'rl-scrim', { 'aria-hidden': true }, gradients());
  hud.mountScrim(scrim);
  const setPx = (name: string, px: number) => {
    if (style.getPropertyValue(name) !== `${px}px`) style.setProperty(name, `${px}px`);
  };

  return {
    dim: (on) => void scrim.classList.toggle('is-on', on),
    hidePlates: (hidden) => world?.setPlatesHidden(hidden),
    coverChat: (covered) => options.chat.setCovered(covered),
    changed: options.changed,
    beside: (rect) => viewShiftFor(rect, window.innerWidth, pageHeight()),
    arrange(shift, lit, left) {
      scrim.classList.toggle('is-lit', lit !== null);
      if (lit) {
        setVars(scrim, {
          '--lit-x': `${((lit.x / window.innerWidth) * 100).toFixed(1)}%`,
          '--lit-y': `${((lit.y / pageHeight()) * 100).toFixed(1)}%`,
        });
      }
      // The figure stands where the notices are: they go beside it (character-window.css).
      slot.classList.toggle('hud__character-slot--raised', shift.y > 0);
      setPx('--character-window-h', options.toastsAbove());
      // The chat ends left of the window (chat.css).
      if (left !== null) setPx('--character-window-left', left);
      // The software keyboard covers the lower part of the page, the own figure with it.
      const lift = keyboardLift();
      world?.setViewShift(
        lift === 0 ? shift : { x: shift.x, y: shift.y + lift },
        typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches,
      );
    },
  };
}
