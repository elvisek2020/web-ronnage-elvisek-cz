/**
 * The `press` action `party` (D1, default P): opens and closes the window „Družina“. Its own listener, bound by the feature `party` and only while the bond is
 * awake. The rules of the other window keys: nothing while typing, with Ctrl/Alt/Meta, on repeat, or under a menu.
 */
import { actionsByCode, type KeyBindings } from './keymap';
import { belongsToWidget } from './world-keys';

export interface PartyKeyHandlers {
  bindings: () => KeyBindings;
  /** Keys belong to the world (`WorldContext.ready`). */
  ready: () => boolean;
  toggle: () => void;
  isTyping: (target: EventTarget | null) => boolean;
  isWidget: (target: EventTarget | null) => boolean;
}

export function bindPartyKey(
  target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>,
  { bindings, isTyping, isWidget, ready, toggle }: PartyKeyHandlers,
): () => void {
  const onKeyDown = (raw: Event) => {
    const event = raw as KeyboardEvent;
    const { code } = event;
    if (event.repeat || event.ctrlKey || event.altKey || event.metaKey || !ready()) return;
    if (isTyping(event.target) || belongsToWidget({ code, widget: isWidget(event.target) })) return;
    if (actionsByCode(bindings()).get(code)?.includes('party') !== true) return;
    event.preventDefault();
    toggle();
  };
  target.addEventListener('keydown', onKeyDown);
  return () => target.removeEventListener('keydown', onKeyDown);
}
