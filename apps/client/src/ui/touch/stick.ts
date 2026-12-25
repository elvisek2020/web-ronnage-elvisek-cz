/**
 * The walking stick under the left thumb (docs/modules/client-touch.md „Páčka“): where it may begin, how it looks and when
 * it lets go by itself. What the finger orders is `input/touch-stick.ts`.
 */
import { DEVICE_STORAGE } from '../../host/tokens';
import { STICK_RADIUS_PX, worldStick, type HeldStick } from '../../input/touch-stick';
import { el } from '../dom';
import type { TouchPart } from './part';
import './stick.css';

/** This device has seen the stick at work: no outline any more. */
const USED_KEY = 'ronnage.stick.v1';
/** How far the knob goes (share of the radius): it stays inside the ring, the thumb may go on. */
const KNOB_REACH = 0.8;

export const stick: TouchPart = (ctx) => {
  const storage = ctx.use(DEVICE_STORAGE);
  const world = ctx.hud.element;

  // A part of the left column: it always ends over the line of the chat, and the first steps stand over it.
  const area = el('div', { className: 'stick-area', attrs: { 'aria-hidden': 'true' } });
  if (storage?.getItem(USED_KEY) == null) area.classList.add('is-new');
  world.querySelector('.hud__left > .hud__chat')?.before(area);

  const knob = el('div', { className: 'stick__knob' });
  const ring = el('div', { className: 'stick__ring' }, knob);
  const layer = el('div', { className: 'stick', attrs: { 'aria-hidden': 'true' } }, ring);
  world.prepend(layer);
  /** The HUD is zoomed (`--ui-scale`): px of the page for one of its own. */
  const scaleOf = ({ width }: DOMRect) => (layer.offsetWidth > 0 ? width / layer.offsetWidth : 1);

  const stopOffer = worldStick.offer(() => {
    // Under an open chat, behind a window and for the dead the sheet takes the area away.
    const box = area.getBoundingClientRect();
    if (box.width === 0 || box.height === 0 || ctx.me.dead) return null;
    return { area: box, radiusPx: STICK_RADIUS_PX * scaleOf(layer.getBoundingClientRect()) };
  });

  const place = (node: HTMLElement, x: number, y: number) =>
    node.style.setProperty('transform', `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`);
  /** The middle the ring stands on, null = it is away. */
  let shown: HeldStick['middle'] | null = null;
  const draw = (held: HeldStick | null) => {
    layer.classList.toggle('is-held', held !== null);
    if (!held) {
      shown = null;
      return;
    }
    const { middle, dx, dy, radiusPx, axes } = held;
    if (middle !== shown) {
      shown = middle;
      const box = layer.getBoundingClientRect();
      const scale = scaleOf(box);
      place(ring, (middle.x - box.left) / scale, (middle.y - box.top) / scale);
      if (area.classList.contains('is-new')) {
        area.classList.remove('is-new');
        storage?.setItem(USED_KEY, 'used');
      }
    }
    const reach = Math.min(KNOB_REACH, Math.hypot(dx, dy) / radiusPx) * STICK_RADIUS_PX;
    const angle = Math.atan2(dy, dx);
    place(knob, Math.cos(angle) * reach, Math.sin(angle) * reach);
    ring.style.setProperty('--turn', `${angle.toFixed(3)}rad`);
    ring.classList.toggle('is-running', axes.run === true);
  };
  const stopWatch = worldStick.watch(draw);

  const letGo = () => worldStick.release();
  return {
    died: letGo,
    roomChanged: letGo,
    frame() {
      if (!worldStick.held) return;
      // Something modal, or a window that dims the world: no window is named here.
      if (!ctx.ready() || ctx.me.dead || world.querySelector('.rl-scrim.is-on')) letGo();
    },
    dispose() {
      stopOffer();
      stopWatch();
      area.remove();
      layer.remove();
    },
  };
};
