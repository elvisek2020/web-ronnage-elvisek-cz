/** R3: the card at the old lamp in the slot of the large windows, as „Síň slávy“ has it (`ui/fame/fame-hud.ts`). When it opens is `features/lamp`. */
import type { LampCard } from '../../answers/lamp';
import { ESCAPE_ORDER, oneWindow, type ClientFeaturePart } from '../../host/parts';
import { isTextEntry } from '../../input/escape-key';
import { leftInHud } from '../dom';
import { bindWindowKeys } from '../ledger';
import { createLampWindow, type LampWindow, type LampWindowOptions } from './lamp-window';

export interface LampHudOptions extends Omit<LampWindowOptions, 'close'> {
  readonly slot: HTMLElement;
  readonly sounds: { open(): void; close(): void };
  readonly changed: (open: boolean) => void;
  readonly keysEnabled: () => boolean;
}
export interface LampHud {
  readonly isOpen: boolean;
  open(card: LampCard): void;
  update(card: LampCard): void;
  close(): void;
  readonly part: Pick<ClientFeaturePart, 'windows' | 'escape'>;
  destroy(): void;
}

/** Longest entrance of the window (ledger.css, ms). */
const ENTER_MS = 450;

export function createLampHud(options: LampHudOptions): LampHud {
  const { slot, sounds } = options;
  let view: LampWindow | null = null;

  function close(): void {
    if (!view) return;
    const { activeElement } = document;
    const focused = activeElement instanceof HTMLElement && view.element.contains(activeElement);
    view.element.remove();
    view = null;
    // The keys go back to the world.
    if (focused) activeElement.blur();
    sounds.close();
    options.changed(false);
  }
  const unbindKeys = bindWindowKeys(window, {
    current: () => (view && options.keysEnabled() ? view : null),
  });
  const own = oneWindow({
    id: 'lamp',
    group: 'large',
    isOpen: () => view !== null,
    close,
    rect: () => view?.element.getBoundingClientRect() ?? null,
    left: () => leftInHud(view?.element),
    dims: true,
    hidesPlates: true,
    coversChat: 'when_narrow',
    takesKey: true,
  });

  return {
    get isOpen() {
      return view !== null;
    },
    open(card) {
      if (view) return;
      // Never out of a text the player is writing.
      const takeFocus = !isTextEntry(document.activeElement);
      const opened = createLampWindow({ ...options, close });
      view = opened;
      opened.update(card);
      opened.element.classList.add('is-entering');
      setTimeout(() => opened.element.classList.remove('is-entering'), ENTER_MS);
      slot.append(opened.element);
      options.changed(true);
      sounds.open();
      if (takeFocus) opened.focus();
    },
    update: (card) => view?.update(card),
    close,
    part: {
      windows: own.windows ?? [],
      escape: [
        {
          order: ESCAPE_ORDER.question,
          active: () => view?.asks === true,
          run: () => view?.unask(),
        },
        ...(own.escape ?? []),
      ],
    },
    destroy() {
      close();
      unbindKeys();
    },
  };
}
