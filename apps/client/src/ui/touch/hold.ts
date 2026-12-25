/**
 * A finger that rests on something of the HUD (docs/modules/client-touch.md „Podržení“): one bubble with the words a mouse
 * reads in a tooltip (`title`); letting go does nothing. A thing without such words is left alone: there a slow tap is a tap.
 */
import { isWritingField } from '../../input/browser-gestures';
import { isWorldThrough } from '../../input/world-through';
import { LOOT_LABEL_ID_ATTRIBUTE } from '../../util/targeting';
import { HOLD_MS, HOLD_TRAVEL_PX } from '../drag/contracts';
import { LATE_CLICK_MS, swallowClick } from '../drag/late-click';
import { hostBubble, showBubble } from './bubble';
import type { TouchPage } from './page';
import { PRESSABLE } from './second-finger';

/**
 * The words about whatever is under the finger, '' = none. Those of a thing around a button are not about the button, else
 * a slow tap on it would do nothing without a reason.
 */
function wordsOf(target: EventTarget | null): string {
  if (!(target instanceof Element) || isWritingField(target) || isWorldThrough(target)) return '';
  const button = target.closest<HTMLElement>(PRESSABLE);
  for (let at: Element | null = target; at; at = at.parentElement) {
    // The label of a drop in the world: its tooltip says how to click.
    if (at.hasAttribute(LOOT_LABEL_ID_ATTRIBUTE)) return at.textContent;
    const { title } = at as HTMLElement;
    if (title) return title;
    if (at === button) break;
  }
  // A tooltip of the game's own (`hud-menu.ts`).
  return button?.querySelector('[role="tooltip"]')?.textContent ?? '';
}

export function bindHold({ hud }: TouchPage): void {
  hostBubble(hud);
  // The labels of the drops do not lie in the HUD.
  (hud.parentElement ?? hud).addEventListener(
    'pointerdown',
    (event) => {
      if (event.pointerType !== 'touch') return;
      const words = wordsOf(event.target);
      if (words) rest(event, words);
    },
    true,
  );
}

/** From here until this finger is lifted. */
function rest(press: PointerEvent, words: string): void {
  const { pointerId, clientX: x, clientY: y, timeStamp } = press;
  let hide: (() => void) | null = null;
  /** The words were there, or another finger kept them away: after `HOLD_MS` letting go is no tap. */
  let told = false;
  const timer = setTimeout(() => {
    told = true;
    hide = showBubble(words, { x, y });
  }, HOLD_MS);
  const quiet = () => {
    clearTimeout(timer);
    hide?.();
  };
  const leave = () => {
    quiet();
    for (const [type, listener] of listeners) window.removeEventListener(type, listener, true);
  };
  const listeners: readonly [string, (event: Event) => void][] = [
    [
      'pointermove',
      (event) => {
        const { clientX, clientY } = event as PointerEvent;
        // It carries the thing now, or it slipped.
        if (isMine(event) && Math.hypot(clientX - x, clientY - y) >= HOLD_TRAVEL_PX) quiet();
      },
    ],
    [
      'pointerdown',
      (event) => {
        // The only finger on the glass: this one was never reported as lifted.
        if ((event as PointerEvent).isPrimary) leave();
        else {
          told = true;
          quiet();
        }
      },
    ],
    [
      'pointerup',
      (event) => {
        if (!isMine(event)) return;
        leave();
        // Lifted in time on a page that stood still: a tap, although the timer came first.
        if (told && event.timeStamp - timeStamp >= HOLD_MS) swallowClick(window, LATE_CLICK_MS);
      },
    ],
    ['pointercancel', (event) => void (isMine(event) && leave())],
  ];
  const isMine = (event: Event) => (event as PointerEvent).pointerId === pointerId;
  for (const [type, listener] of listeners) window.addEventListener(type, listener, true);
}
