/**
 * The hold action `hotbar_page` (R2.1, default Shift): the other page of the action bar while the key is down. Its own
 * listener, bound by the feature `skills`.
 *
 * A page that stays turned after the key is up costs a fight, and browsers lose the end of a key in many ways. So the key is
 * forgotten with a lost window, a hidden page, a text field that takes the focus, a menu over the world (`check`, every
 * frame) and Cmd (macOS sends no keyup beside it), and Shift also as soon as any event says that it is up.
 *
 * All in the capture phase: the page has to be right before the key of a place is read.
 */
import type { Translate } from '../i18n/translator';
import { actionsByCode, primaryKeyText, type KeyBindings } from './keymap';
import { belongsToWidget } from './world-keys';

const ACTION = 'hotbar_page';
const SHIFTS: readonly string[] = ['ShiftLeft', 'ShiftRight'];
const CAPTURE = { capture: true };

/** What the key is called, null = unbound. Both Shifts are one key: „Shift“, not „Levý Shift“. */
export function pageKeyName(bindings: KeyBindings, t: Translate): string | null {
  const codes = bindings[ACTION];
  if (codes.every((code) => code === null)) return null;
  return SHIFTS.every((code) => codes.includes(code))
    ? t('ui.keybind.key.shift')
    : primaryKeyText(bindings, ACTION, t);
}

type Listening = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;

export interface PageKeyHandlers {
  bindings: () => KeyBindings;
  /** Keys belong to the world (`WorldContext.ready`). */
  ready: () => boolean;
  held: (on: boolean) => void;
  /** True when the event's target is a text field (`isTypingTarget`). */
  isTyping: (target: EventTarget | null) => boolean;
  /** `isKeyboardWidget` of the target. */
  isWidget: (target: EventTarget | null) => boolean;
}

export interface PageKey {
  /** Every frame: a menu that opened meanwhile lets the key go. */
  check(): void;
  dispose(): void;
}

export function bindPageKey(
  view: Listening,
  page: Listening & { readonly hidden: boolean },
  { bindings, ready, held, isTyping, isWidget }: PageKeyHandlers,
): PageKey {
  const down = new Set<string>();
  let told = false;
  const tell = () => {
    if (told === down.size > 0) return;
    told = !told;
    held(told);
  };
  const forget = (codes: readonly string[] = [...down]) => {
    for (const code of codes) down.delete(code);
    tell();
  };
  const shiftUp = (event: { readonly shiftKey: boolean }) => {
    if (down.size > 0 && !event.shiftKey) forget(SHIFTS);
  };

  const onKeyDown = (raw: Event) => {
    const event = raw as KeyboardEvent;
    const { code, target } = event;
    if (isTyping(target)) return forget();
    if (!SHIFTS.includes(code)) shiftUp(event);
    if (event.repeat || event.ctrlKey || event.altKey || event.metaKey || !ready()) return;
    if (belongsToWidget({ code, widget: isWidget(target) })) return;
    if (actionsByCode(bindings()).get(code)?.includes(ACTION) !== true) return;
    down.add(code);
    tell();
  };
  const onKeyUp = (raw: Event) => {
    const event = raw as KeyboardEvent;
    if (/^(?:Meta|OS)/.test(event.code)) return forget();
    down.delete(event.code);
    shiftUp(event);
    tell();
  };
  const onPointer = (raw: Event) => {
    const event = raw as PointerEvent;
    // Nobody promises that a finger knows of the keyboard beside the tablet.
    if (event.pointerType === 'mouse') shiftUp(event);
  };
  const onFocus = (event: Event) => {
    if (isTyping(event.target)) forget();
  };
  // The capture phase also brings the blur of every element.
  const onBlur = (event: Event) => {
    if (event.target === view) forget();
  };
  const onHidden = () => {
    if (page.hidden) forget();
  };

  const listeners: readonly [Listening, string, (event: Event) => void][] = [
    [view, 'keydown', onKeyDown],
    [view, 'keyup', onKeyUp],
    [view, 'pointerdown', onPointer],
    [view, 'focusin', onFocus],
    [view, 'blur', onBlur],
    [page, 'visibilitychange', onHidden],
  ];
  for (const [at, type, listener] of listeners) at.addEventListener(type, listener, CAPTURE);
  return {
    check: () => {
      if (down.size > 0 && !ready()) forget();
    },
    dispose() {
      forget();
      for (const [at, type, listener] of listeners) at.removeEventListener(type, listener, CAPTURE);
    },
  };
}
