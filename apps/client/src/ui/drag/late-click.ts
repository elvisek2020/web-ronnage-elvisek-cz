/** How long (ms) the click of a lifted finger may take: Safari on an iPad sends it 10 to 25 ms after `pointerup`. */
export const LATE_CLICK_MS = 500;

/**
 * Takes the next click away from everybody, for at most `withinMs` and only until the next press. The browser sends the
 * click of a press right after its `pointerup`, of a finger in a later task. `mine` = which click is meant (any).
 */
export function swallowClick(
  view: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>,
  withinMs: number,
  mine: (event: Event) => boolean = () => true,
): void {
  const swallow = (event: Event) => {
    if (!mine(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    end();
  };
  const end = () => {
    clearTimeout(timer);
    view.removeEventListener('click', swallow, true);
    view.removeEventListener('pointerdown', end, true);
  };
  const timer = setTimeout(end, withinMs);
  view.addEventListener('click', swallow, true);
  view.addEventListener('pointerdown', end, true);
}
