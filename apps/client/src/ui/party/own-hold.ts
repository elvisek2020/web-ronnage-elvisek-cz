/**
 * A finger that rests on something with a menu of its own (docs/modules/client-touch.md „Tlačítko s vlastním podržením“): after `HOLD_MS` the menu opens and
 * letting go is no tap. With a mouse the right button does it, with a keyboard the key of the menu. Such an element has no `title`.
 */
import { HOLD_MS, HOLD_TRAVEL_PX } from '../drag/contracts';
import { LATE_CLICK_MS, swallowClick } from '../drag/late-click';

export function bindOwnHold(element: HTMLElement, open: () => void): void {
  let press: { readonly id: number; readonly x: number; readonly y: number } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let opened = false;
  const end = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    press = null;
  };
  element.addEventListener('pointerdown', (event) => {
    end();
    opened = false;
    if (event.pointerType !== 'touch') return;
    press = { id: event.pointerId, x: event.clientX, y: event.clientY };
    timer = setTimeout(() => {
      timer = null;
      opened = true;
      open();
    }, HOLD_MS);
  });
  element.addEventListener('pointermove', (event) => {
    if (event.pointerId !== press?.id) return;
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) >= HOLD_TRAVEL_PX) end();
  });
  element.addEventListener('pointerup', () => {
    if (opened) swallowClick(window, LATE_CLICK_MS);
    opened = false;
    end();
  });
  for (const over of ['pointercancel', 'pointerleave'] as const)
    element.addEventListener(over, end);
  element.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    // A long press of Android brings both.
    if (!opened) open();
  });
}
