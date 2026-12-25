/**
 * A button under one finger while another one rests somewhere (docs/modules/client-touch.md „Druhý prst“): Safari makes no
 * `click` of touches that overlap, neither for the second nor for the first. So the button is pressed here.
 */
import { TAP_MAX_TRAVEL_PX } from '../../input/touch-gestures';
import { LATE_CLICK_MS, swallowClick } from '../drag/late-click';
import type { TouchPage } from './page';

/** What a tap presses. */
export const PRESSABLE =
  'button, a[href], input[type="checkbox"], [role="button"], [role="option"], [role="tab"], [role="switch"]';

interface Finger {
  readonly button: HTMLElement | null;
  readonly x: number;
  readonly y: number;
  /** When it came down: the time the glass gave it, and when the page heard of it. */
  readonly pressedAt: number;
  readonly heardAt: number;
  /** Another finger was down at the same time. */
  shared: boolean;
}

/**
 * Down and up in the same moment, by the glass and by the page: nobody's finger. The simulator puts such a touch before every
 * second finger, and with it a switch turned twice. One of the two clocks is not enough: Safari sometimes gives both ends of a
 * real tap the same time (measured), and a page that stood still hears of both at once.
 */
const isGhost = ({ pressedAt, heardAt }: Finger, { timeStamp }: PointerEvent): boolean =>
  timeStamp === pressedAt && performance.now() - heardAt < GHOST_MS;
/** Shorter (ms) than a tap: the page hears of the end of such a touch up to 24 ms after its beginning (measured). */
const GHOST_MS = 30;

const began = ({ x, y }: Finger, { clientX, clientY }: PointerEvent): boolean =>
  Math.hypot(clientX - x, clientY - y) <= TAP_MAX_TRAVEL_PX;

export function bindSecondFinger({ hud }: TouchPage): void {
  // Around the HUD and the world: a finger in either of them counts.
  const page = hud.parentElement ?? hud;
  const fingers = new Map<number, Finger>();

  page.addEventListener(
    'pointerdown',
    (event) => {
      if (event.pointerType !== 'touch') return;
      // The only finger on the glass; Safari may never have said that an older one was lifted.
      if (event.isPrimary) fingers.clear();
      const shared = fingers.size > 0;
      for (const finger of fingers.values()) finger.shared = true;
      const { target, pointerId, clientX: x, clientY: y } = event;
      const button = target instanceof Element ? target.closest<HTMLElement>(PRESSABLE) : null;
      fingers.set(pointerId, {
        button,
        x,
        y,
        pressedAt: event.timeStamp,
        heardAt: performance.now(),
        shared,
      });
    },
    true,
  );
  // The pointer events do not know everything, `touches` does: who is on the glass now.
  page.addEventListener(
    'touchstart',
    (event) => {
      const newest = [...fingers].at(-1);
      if (!newest) return;
      const [id, finger] = newest;
      // One that scrolls a list has lost its pointer (`pointercancel`) and keeps Safari from any click all the same.
      if (event.touches.length > 1) finger.shared = true;
      else if (fingers.size > 1) {
        fingers.clear();
        fingers.set(id, { ...finger, shared: false });
      }
    },
    { capture: true, passive: true },
  );
  page.addEventListener(
    'pointerup',
    (event) => {
      let finger = fingers.get(event.pointerId);
      fingers.delete(event.pointerId);
      if (!finger?.shared || isGhost(finger, event)) return;
      if (!began(finger, event)) {
        // Of two fingers of the simulator the one that is lifted first may get the number of the other (XCTest).
        const swapped = [...fingers].find(([, other]) => began(other, event));
        if (!swapped) return;
        fingers.set(swapped[0], finger);
        finger = swapped[1];
      }
      const { button } = finger;
      if (!button?.isConnected) return;
      // However long it rested: a hold that did something has just asked to swallow this click (`hold.ts`), or the button
      // knows of its own hold; on any other button a slow tap is a tap, as with one finger.
      button.click();
      // Another browser may send its own click for it.
      swallowClick(
        window,
        LATE_CLICK_MS,
        ({ isTrusted, target }) => isTrusted && button.contains(target as Node | null),
      );
    },
    true,
  );
  page.addEventListener('pointercancel', (event) => void fingers.delete(event.pointerId), true);
}
