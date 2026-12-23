/**
 * M4.16 (docs/milestones/M4.16.md §2.3): is the focused control one the player walked to with `Tab`?
 * Only such a control keeps Space for itself. `:focus-visible` cannot tell: it is also set when a script
 * gives the focus back (a closed menu to its button), and the next Space would press that button.
 *
 * The browser moves the focus as the default action of the `Tab` press, so inside the same task.
 */
type Listened = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;

let focusedByTab: EventTarget | null = null;

/** Starts watching (once per page); returns the unbind function. */
export function trackKeyboardFocus(target: Listened): () => void {
  let tabbing = false;
  const onKeyDown = (event: Event) => {
    if ((event as KeyboardEvent).key !== 'Tab') return;
    tabbing = true;
    setTimeout(() => {
      tabbing = false;
    }, 0);
  };
  const onFocusIn = (event: Event) => {
    focusedByTab = tabbing ? event.target : null;
  };
  // A press with the mouse on it: from now on it is a control of the mouse.
  const onPointerDown = () => {
    focusedByTab = null;
  };
  target.addEventListener('keydown', onKeyDown, { capture: true });
  target.addEventListener('focusin', onFocusIn, { capture: true });
  target.addEventListener('pointerdown', onPointerDown, { capture: true });
  return () => {
    focusedByTab = null;
    target.removeEventListener('keydown', onKeyDown, { capture: true });
    target.removeEventListener('focusin', onFocusIn, { capture: true });
    target.removeEventListener('pointerdown', onPointerDown, { capture: true });
  };
}

/** The key went to a control that has the focus because of `Tab`. */
export function isKeyboardWidget(target: EventTarget | null): boolean {
  return target !== null && target === focusedByTab;
}
