/**
 * The hall of fame in the world (docs/modules/client-fame.md): its window opens at a totem, in the slot of the
 * character window like the talk, the shop and „Úkoly“, so the world runs on and its keys stay with the player. Who
 * opens and closes it is the feature (`features/fame/feature.ts`, `fame/totem-visit.ts`). Closed it costs nothing.
 */
import { oneWindow, type ClientFeaturePart } from '../../host/parts';
import { isTextEntry } from '../../input/escape-key';
import { leftInHud } from '../dom';
import { bindWindowKeys } from '../ledger';
import { createFameWindow, type FameWindow, type FameWindowOptions } from './fame-window';

export interface FameHudOptions extends Omit<FameWindowOptions, 'close'> {
  /** Layer the window stands in (`.hud__character-slot`). */
  slot: HTMLElement;
  sounds: { open(): void; close(): void };
  /** The window opened or closed. */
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
  /** The window for the host (M4.20). */
  readonly part: ClientFeaturePart;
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
    part: oneWindow({
      id: 'fame',
      group: 'large',
      isOpen: () => view !== null,
      close,
      rect: () => view?.element.getBoundingClientRect() ?? null,
      left: () => leftInHud(view?.element),
      dims: true,
      hidesPlates: true,
      // Beside the window the chat stays; in a small room its list would look out from behind it.
      coversChat: 'when_narrow',
      takesKey: true,
    }),
    destroy() {
      close();
      unbindKeys();
    },
  };
}
