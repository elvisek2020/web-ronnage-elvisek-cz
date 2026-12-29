/**
 * A round button with a hold of its own that goes on (docs/modules/client-touch.md „Tlačítko s vlastním podržením“): after
 * `HOLD_MS` it opens something, the same finger may slide on to it, and letting go is no tap. Such a button has no `title`.
 */
import { HOLD_MS, HOLD_TRAVEL_PX } from '../drag/contracts';
import { LATE_CLICK_MS, swallowClick } from '../drag/late-click';

/**
 * A page that stood still hears of the lifted finger right after its own late timer (ms). Longer than this the card was seen, whatever
 * the times of the two events say: Safari sometimes gives both ends of a touch the same one (measured in the simulator).
 */
const STOOD_STILL_MS = 100;

export interface SlideHold {
  readonly open: () => void;
  /** The finger moved while it is open (px of the page). */
  readonly slide: (x: number, y: number) => void;
  /** It was lifted there. */
  readonly lift: (x: number, y: number) => void;
  /** It was a tap after all: the page stood still and the timer came first. */
  readonly undo: () => void;
}

/** Returns whether the press that clicks now was a hold: the click of a second finger comes before its `pointerup`. */
export function bindSlideHold(button: HTMLElement, hold: SlideHold): () => boolean {
  let press: { id: number; x: number; y: number; at: number } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let held = false;
  let openedAt = 0;
  const open = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    held = true;
    openedAt = performance.now();
    hold.open();
  };
  /**
   * The finger rested long enough by the glass, but the page stood still and hears of its end before its own timer. Before
   * everybody else: the click of a second finger comes from a listener of the page (`second-finger.ts`).
   */
  const late = (event: PointerEvent) => {
    if (event.pointerId === press?.id && !held && event.timeStamp - press.at >= HOLD_MS) open();
  };
  const end = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    press = null;
    held = false;
    window.removeEventListener('pointerup', late, true);
  };
  button.addEventListener('pointerdown', (event) => {
    end();
    if (event.pointerType === 'mouse') return;
    press = { id: event.pointerId, x: event.clientX, y: event.clientY, at: event.timeStamp };
    timer = setTimeout(open, HOLD_MS);
    window.addEventListener('pointerup', late, true);
  });
  button.addEventListener('pointermove', (event) => {
    if (event.pointerId !== press?.id) return;
    const { clientX: x, clientY: y } = event;
    if (held) hold.slide(x, y);
    else if (Math.hypot(x - press.x, y - press.y) >= HOLD_TRAVEL_PX) end();
  });
  button.addEventListener('pointerup', (event) => {
    if (event.pointerId !== press?.id) return;
    const isSeen = performance.now() - openedAt >= STOOD_STILL_MS;
    const isHold = held && (isSeen || event.timeStamp - press.at >= HOLD_MS);
    if (isHold) {
      swallowClick(window, LATE_CLICK_MS);
      hold.lift(event.clientX, event.clientY);
    } else if (held) hold.undo();
    end();
  });
  button.addEventListener('pointercancel', end);
  // Once it is open the finger scrolls nothing.
  button.addEventListener('touchmove', (event) => held && event.preventDefault(), {
    passive: false,
  });
  // A trackpad beside a tablet.
  button.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    if (press === null && !held) hold.open();
  });
  return () => held;
}
