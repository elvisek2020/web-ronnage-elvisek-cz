/**
 * M6 (docs/milestones/M6-UI.md §13): keys of an open „Runová kniha“ window. One capture listener on
 * the window, so a used key never reaches the hotbar, the camera or the chat. `Esc` is not here: it
 * belongs to the one Esc handler of the client (`input/escape-key.ts`).
 *
 * `Tab` is walked by script: Safari on a Mac skips buttons unless the player changed a system
 * setting, and the windows must work with the keyboard there too.
 */
import { isTextEntry } from '../../input/escape-key';
import { focusOn } from './build';

/**
 * `used` = handled here (default action and other listeners off), `native` = the browser presses the
 * focused button, nobody else sees the key, `pass` = not a key of the window.
 */
export type KeyUse = 'used' | 'native' | 'pass';

export interface WindowKeyHost {
  /** The open window, null = none, or something lies above it. */
  current(): { readonly element: HTMLElement; key(event: KeyboardEvent): KeyUse } | null;
}

/** Keys a held press must not repeat: a held Enter would trade again and again. */
const ONCE: ReadonlySet<string> = new Set(['Enter', ' ']);

export function bindWindowKeys(
  target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>,
  host: WindowKeyHost,
): () => void {
  const onKeyDown = (raw: Event) => {
    const event = raw as KeyboardEvent;
    const open = host.current();
    if (!open || event.key === 'Escape' || event.isComposing) return;
    if (event.ctrlKey || event.metaKey || (event.altKey && event.key !== 'Alt')) return;
    const focused = event.target instanceof Element ? event.target : null;
    const inside = focused !== null && open.element.contains(focused);
    if (!inside && isTextEntry(focused)) return;
    const use = event.repeat && ONCE.has(event.key) ? 'used' : open.key(event);
    if (use === 'pass') return;
    if (use === 'used') event.preventDefault();
    event.stopImmediatePropagation();
  };
  target.addEventListener('keydown', onKeyDown, { capture: true });
  return () => target.removeEventListener('keydown', onKeyDown, { capture: true });
}

/** Number key of the row above the letters or the numeric pad (any keyboard layout), null = none. */
export function digitOf(code: string): number | null {
  const digit = /^(?:Digit|Numpad)([0-9])$/.exec(code)?.[1];
  return digit === undefined ? null : Number(digit);
}

const FOCUSABLE = 'button, input, [tabindex]';

/** Moves the focus to the next (or previous) control that can take it, round the ends of the window. */
export function stepFocus(root: HTMLElement, back: boolean): void {
  const stops = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (node) => node.tabIndex >= 0 && node.offsetParent !== null && !node.matches(':disabled'),
  );
  const at = stops.findIndex((node) => node === document.activeElement);
  const next = at < 0 ? (back ? stops.length - 1 : 0) : at + (back ? -1 : 1);
  focusOn(stops[(next + stops.length) % stops.length]);
}

/** A button (not a row or a cell) has the focus: Enter and Space press it. */
export function pressesButton(root: HTMLElement): boolean {
  const { activeElement } = document;
  return (
    activeElement !== null &&
    root.contains(activeElement) &&
    activeElement.matches('button:not([role="option"])')
  );
}
