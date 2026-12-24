/**
 * The hall of fame in the world (docs/modules/client-fame.md): its window opens at a totem, in the slot of the
 * character window like the talk, the shop and „Úkoly“, so the world runs on and its keys stay with the player. Who
 * opens and closes it is the app (`fame/totem-visit.ts`, `App.openHallOfFame`). Closed it costs nothing.
 */
import { isTextEntry } from '../../input/escape-key';
import { bindWindowKeys } from '../ledger';
import { createFameWindow, type FameWindow, type FameWindowOptions } from './fame-window';

export interface FameHudOptions extends Omit<FameWindowOptions, 'close'> {
  /** Layer the window stands in (`.hud__character-slot`). */
  slot: HTMLElement;
  sounds: { open(): void; close(): void };
  /** The window opened or closed (exclusive windows, view, plates). */
  changed: (open: boolean) => void;
  /** The keys belong to the window (nothing modal lies above it). */
  keysEnabled: () => boolean;
  /** Tests: a fake target. */
  keyTarget?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
}

export interface FameHud {
  readonly isOpen: boolean;
  /** Asks the server once; an open window stays as it is. */
  open(): void;
  /** `Esc`, ×, leaving, a blow, another window: nothing happens without a window. */
  close(): void;
  /** Left edge of the open window in local px, null = closed. */
  readonly windowLeft: number | null;
  /** Rectangle of the open window in client px, null = closed. */
  rect(): DOMRect | null;
  destroy(): void;
}

/** Longest entrance of the window (ledger.css, ms). */
const ENTER_MS = 450;

export function createFameHud(options: FameHudOptions): FameHud {
  const { slot, sounds } = options;
  let view: FameWindow | null = null;

  function close(): void {
    if (!view) return;
    const { activeElement } = document;
    const focused = activeElement instanceof HTMLElement && view.element.contains(activeElement);
    view.destroy();
    view = null;
    // The keys go back to the world.
    if (focused) activeElement.blur();
    sounds.close();
    options.changed(false);
  }

  const unbindKeys = bindWindowKeys(options.keyTarget ?? window, {
    current: () => (view && options.keysEnabled() ? view : null),
  });

  return {
    get isOpen() {
      return view !== null;
    },
    open() {
      if (view) return;
      // Never out of a text the player is writing.
      const takeFocus = !isTextEntry(document.activeElement);
      const opened = createFameWindow({ ...options, close });
      view = opened;
      opened.element.classList.add('is-entering');
      setTimeout(() => opened.element.classList.remove('is-entering'), ENTER_MS);
      slot.append(opened.element);
      options.changed(true);
      sounds.open();
      if (takeFocus) opened.focus();
    },
    close,
    get windowLeft() {
      if (!view) return null;
      const { left, width } = view.element.getBoundingClientRect();
      return width > 0 ? Math.round((left * view.element.offsetWidth) / width) : null;
    },
    rect: () => view?.element.getBoundingClientRect() ?? null,
    destroy() {
      close();
      unbindKeys();
    },
  };
}
