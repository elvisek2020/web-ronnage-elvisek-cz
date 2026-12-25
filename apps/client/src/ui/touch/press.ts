/**
 * A button under a finger (docs/modules/client-touch.md „Tlačítka pod palci“). The finger hides it, so the answer has to
 * come at once and stay long enough to be seen beside the finger; `:active` of Safari does neither.
 */

/** A quick tap still shows its press for this long (ms). */
export const PRESS_SHOWN_MS = 140;
/** The class of a button that is pressed. */
export const DOWN_CLASS = 'is-down';

/** Shows presses of `button` and runs `run` at a click (also one of the second finger, `button.click()`). */
export function pressable(button: HTMLButtonElement, run: () => void): void {
  let since = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const lift = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    window.removeEventListener('pointerdown', onNext, true);
    button.classList.remove(DOWN_CLASS);
  };
  // The only finger on the glass: Safari never said that this one was lifted.
  const onNext = (event: PointerEvent) => {
    if (event.isPrimary) lift();
  };
  button.addEventListener('pointerdown', () => {
    lift();
    since = performance.now();
    button.classList.add(DOWN_CLASS);
    window.addEventListener('pointerdown', onNext, true);
  });
  for (const over of ['pointerup', 'pointercancel', 'pointerleave'] as const)
    button.addEventListener(over, () => {
      if (timer !== null || !button.classList.contains(DOWN_CLASS)) return;
      timer = setTimeout(lift, Math.max(0, since + PRESS_SHOWN_MS - performance.now()));
    });
  // The focus stays where it was: neither Space nor Enter may press the button again.
  button.addEventListener('mousedown', (event) => event.preventDefault());
  button.addEventListener('click', (event) => {
    if (event.detail > 0) button.blur();
    run();
  });
}

/** Writes an attribute only when it differs; null takes it away. */
export function setAttr(node: HTMLElement, name: string, value: string | null): void {
  if (value === null) node.removeAttribute(name);
  else if (node.getAttribute(name) !== value) node.setAttribute(name, value);
}
