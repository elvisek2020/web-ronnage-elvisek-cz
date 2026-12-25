/** One bubble with words beside a resting finger (docs/modules/client-touch.md „Podržení“): of the HUD and of the world. */
import './bubble.css';
import { FINGER_REACH_PX } from '../../input/pointer';
import { el } from '../dom';

interface Point {
  readonly x: number;
  readonly y: number;
}
interface Size {
  readonly width: number;
  readonly height: number;
}

/** Between the finger and the words (px). */
const GAP_PX = 16;
/** Between the words and the edge of the page (px). */
const EDGE_PX = 8;

const within = (value: number, room: number) => Math.max(EDGE_PX, Math.min(value, room - EDGE_PX));

/**
 * Upper left corner of the bubble: over the finger; without room there beside it, on the side with more room, because the
 * hand lies below. `finger` = its middle.
 */
export function bubblePlace(finger: Point, bubble: Size, page: Size): Point {
  const clear = FINGER_REACH_PX + GAP_PX;
  const top = finger.y - clear - bubble.height;
  if (top >= EDGE_PX)
    return { x: within(finger.x - bubble.width / 2, page.width - bubble.width), y: top };
  const right = finger.x < page.width / 2;
  return {
    x: within(
      right ? finger.x + clear : finger.x - clear - bubble.width,
      page.width - bubble.width,
    ),
    y: within(finger.y - bubble.height / 2, page.height - bubble.height),
  };
}

let host: HTMLElement | null = null;
let shown: HTMLElement | null = null;

/** `.hud`, once per page (`hold.ts`). */
export function hostBubble(hud: HTMLElement): void {
  host = hud;
}

/** Shows the words over a finger at `at` (px of the page); another bubble goes. Returns how to take it away. */
export function showBubble(text: string, at: Point): () => void {
  shown?.remove();
  if (!host) return () => undefined;
  const bubble = el('div', { className: 'touch-bubble', text });
  const layer = el(
    'div',
    { className: 'touch-bubble-layer', attrs: { 'aria-hidden': 'true' } },
    bubble,
  );
  shown = layer;
  host.append(layer);
  // The HUD is zoomed (`--ui-scale`): from px of the page to its own.
  const box = layer.getBoundingClientRect();
  const scale = layer.offsetWidth > 0 ? box.width / layer.offsetWidth : 1;
  const { x, y } = bubblePlace(
    { x: (at.x - box.left) / scale, y: (at.y - box.top) / scale },
    { width: bubble.offsetWidth, height: bubble.offsetHeight },
    { width: layer.offsetWidth, height: layer.offsetHeight },
  );
  bubble.style.setProperty('left', `${Math.round(x)}px`);
  bubble.style.setProperty('top', `${Math.round(y)}px`);
  return () => layer.remove();
}
