/**
 * The one Esc listener of the client (M4.4 §3.8): window `keydown` in the capture phase, so it
 * runs before every other key handler (incl. `input/pointer.ts`). When the handler acts on the
 * key it returns true and the event is consumed (`preventDefault` + `stopImmediatePropagation`),
 * so nobody else sees that Escape.
 * M4.5: while a key capture runs (rebinding UI, `key-capture.ts`) Escape belongs to the capture.
 */
import { isKeyCaptureActive } from './key-capture';

/** Input types where Esc belongs to the text field (not to checkboxes, sliders or buttons). */
const TEXT_INPUT_TYPES = new Set(['text', 'email', 'password', 'search', 'number', 'url', 'tel']);

export interface EscapeKeyContext {
  /** The key was pressed while typing in a text field. */
  textEntry: boolean;
}

/** Returns true when it handled the key (the event is then consumed). */
export type EscapeHandler = (context: EscapeKeyContext) => boolean;

/** The parts of a `KeyboardEvent` the filter reads (plain objects in tests). */
export interface EscapeKeyLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  isComposing?: boolean;
}

/** Escape without modifiers and outside an IME composition. Shift is a key of the game: it holds a page of the bar (R2.1). */
export function isPlainEscape(event: EscapeKeyLike): boolean {
  return (
    event.key === 'Escape' &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    event.isComposing !== true
  );
}

/**
 * True for a text entry: `<textarea>`, contenteditable, or an `<input>` of a text-like type.
 * Duck-typed (no `instanceof HTMLElement`) so it runs in node tests.
 */
export function isTextEntry(target: unknown): boolean {
  if (typeof target !== 'object' || target === null) return false;
  const element = target as { tagName?: unknown; type?: unknown; isContentEditable?: unknown };
  if (element.isContentEditable === true) return true;
  const tag = typeof element.tagName === 'string' ? element.tagName.toUpperCase() : '';
  if (tag === 'TEXTAREA') return true;
  if (tag !== 'INPUT') return false;
  const type = typeof element.type === 'string' ? element.type.toLowerCase() : 'text';
  return TEXT_INPUT_TYPES.has(type === '' ? 'text' : type);
}

/**
 * Binds the Esc handler; returns the unbind function. Auto-repeat of a handled press is consumed
 * without calling the handler again (holding Esc does not flicker the menu).
 */
export function bindEscapeKey(
  handler: EscapeHandler,
  target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> = window,
): () => void {
  let lastHandled = false;
  const consume = (event: KeyboardEvent) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const onKeyDown = (event: Event) => {
    const key = event as KeyboardEvent;
    if (!isPlainEscape(key) || isKeyCaptureActive()) return;
    if (key.repeat) {
      if (lastHandled) consume(key);
      return;
    }
    lastHandled = handler({ textEntry: isTextEntry(key.target) });
    if (lastHandled) consume(key);
  };
  target.addEventListener('keydown', onKeyDown, { capture: true });
  return () => target.removeEventListener('keydown', onKeyDown, { capture: true });
}
